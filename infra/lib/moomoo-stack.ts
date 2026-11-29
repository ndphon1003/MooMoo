import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as amplify from 'aws-cdk-lib/aws-amplify';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';

export interface MooMooStackProps extends cdk.StackProps {
  /** HTTPS URL of the GitHub repo Amplify builds from. */
  githubRepo: string;
  /** Secrets Manager secret holding a GitHub token that Amplify uses to read the repo. */
  githubTokenSecretName: string;
  /** Secrets Manager secret (JSON: DATABASE_URL, DIRECT_URL) with the Supabase connection strings. */
  databaseSecretName: string;
  /** Branch that deploys to the public link. Day-to-day work on main does not deploy. */
  branch: string;
  /** Email that gets the spending alerts. */
  alertEmail: string;
  /** Monthly spending limit in USD. At 100% the AI and uploads are cut off. */
  monthlyBudgetUsd: number;
}

/**
 * Everything MooMoo needs on AWS:
 * - Amplify Hosting (Next.js SSR), deploying from GitHub on every push to the release branch
 * - the Supabase Postgres connection strings, read from Secrets Manager (the database itself is on Supabase)
 * - a private S3 bucket for menu and bill photos
 * - an IAM role the server code runs as, allowed to call Bedrock and use the bucket
 * - a monthly budget that emails alerts and, once the limit is reached, cuts off Bedrock and
 *   uploads, so a bug or abuse can't run up a bill
 */
export class MooMooStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: MooMooStackProps) {
    super(scope, id, props);

    // ---------- Database: Supabase (outside AWS) ----------
    // The connection strings live in one Secrets Manager secret that you create by hand
    // (see infra/README.md), JSON with DATABASE_URL (pooled, port 6543) and DIRECT_URL (port 5432).
    const supabase = (key: 'DATABASE_URL' | 'DIRECT_URL') =>
      cdk.SecretValue.secretsManager(props.databaseSecretName, { jsonField: key }).unsafeUnwrap();

    // ---------- Photo storage ----------
    const uploads = new s3.Bucket(this, 'Uploads', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // Browsers upload photos straight to S3 with presigned URLs.
      cors: [
        {
          allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT],
          allowedOrigins: ['*'],
          allowedHeaders: ['*'],
          maxAge: 3000,
        },
      ],
      lifecycleRules: [
        // Preserve receipt evidence; only menu images expire automatically.
        { prefix: 'menus/', expiration: cdk.Duration.days(60) },
        { abortIncompleteMultipartUploadAfter: cdk.Duration.days(1) },
      ],
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ---------- Role the Next.js server code runs as ----------
    const computeRole = new iam.Role(this, 'ComputeRole', {
      assumedBy: new iam.ServicePrincipal('amplify.amazonaws.com'),
      description: 'MooMoo SSR runtime: Bedrock + uploads bucket',
    });
    computeRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
        resources: [
          'arn:aws:bedrock:*::foundation-model/*',
          `arn:aws:bedrock:*:${this.account}:inference-profile/*`,
        ],
      }),
    );
    uploads.grantReadWrite(computeRole);

    // ---------- Hosting ----------
    const app = new amplify.CfnApp(this, 'Web', {
      name: 'moomoo',
      repository: props.githubRepo,
      accessToken: cdk.SecretValue.secretsManager(props.githubTokenSecretName).unsafeUnwrap(),
      platform: 'WEB_COMPUTE',
      computeRoleArn: computeRole.roleArn,
      // Build steps live in amplify.yml at the repo root.
      environmentVariables: [
        { name: 'AMPLIFY_MONOREPO_APP_ROOT', value: 'apps/api' },
        { name: 'APP_REGION', value: this.region },
        { name: 'S3_BUCKET', value: uploads.bucketName },
        { name: 'STORAGE_DRIVER', value: 's3' },
        { name: 'AI_PROVIDER', value: 'bedrock' },
        { name: 'DATABASE_URL', value: supabase('DATABASE_URL') },
        // Only the build's `prisma migrate deploy` uses this; amplify.yml keeps it out of the runtime env.
        { name: 'DIRECT_URL', value: supabase('DIRECT_URL') },
      ],
    });

    const branch = new amplify.CfnBranch(this, 'MainBranch', {
      appId: app.attrAppId,
      branchName: props.branch,
      stage: 'PRODUCTION',
      framework: 'Next.js - SSR',
      enableAutoBuild: true,
    });

    // ---------- Spending guard ----------
    const budgetName = 'moomoo-monthly';
    const email = [{ subscriptionType: 'EMAIL', address: props.alertEmail }];
    const alert = (type: 'ACTUAL' | 'FORECASTED', percent: number) => ({
      notification: {
        notificationType: type,
        comparisonOperator: 'GREATER_THAN',
        threshold: percent,
        thresholdType: 'PERCENTAGE',
      },
      subscribers: email,
    });
    const budget = new budgets.CfnBudget(this, 'Budget', {
      budget: {
        budgetName,
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: props.monthlyBudgetUsd, unit: 'USD' },
      },
      notificationsWithSubscribers: [alert('ACTUAL', 50), alert('ACTUAL', 80), alert('FORECASTED', 100)],
    });

    // Role AWS Budgets uses to carry out the actions below.
    const budgetActionsRole = new iam.Role(this, 'BudgetActionsRole', {
      assumedBy: new iam.ServicePrincipal('budgets.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('AWSBudgetsActionsWithAWSResourceControlAccess'),
      ],
    });

    // At 100%: block every Bedrock call and new uploads from the app (the site itself stays up).
    const killSwitch = new iam.ManagedPolicy(this, 'SpendingKillSwitch', {
      description: 'Attached by the MooMoo budget at 100%: blocks AI calls and uploads. Detach to resume.',
      statements: [
        new iam.PolicyStatement({
          effect: iam.Effect.DENY,
          actions: ['bedrock:*', 's3:PutObject'],
          resources: ['*'],
        }),
      ],
    });
    const atLimit = { type: 'PERCENTAGE', value: 100 };
    const blockAi = new budgets.CfnBudgetsAction(this, 'BudgetBlockAi', {
      budgetName,
      actionType: 'APPLY_IAM_POLICY',
      actionThreshold: atLimit,
      notificationType: 'ACTUAL',
      approvalModel: 'AUTOMATIC',
      executionRoleArn: budgetActionsRole.roleArn,
      definition: {
        iamActionDefinition: { policyArn: killSwitch.managedPolicyArn, roles: [computeRole.roleName] },
      },
      subscribers: [{ type: 'EMAIL', address: props.alertEmail }],
    });
    blockAi.addDependency(budget);

    // ---------- Outputs ----------
    new cdk.CfnOutput(this, 'WebUrl', {
      value: cdk.Fn.join('', ['https://', branch.branchName, '.', app.attrDefaultDomain]),
    });
    new cdk.CfnOutput(this, 'AmplifyAppId', { value: app.attrAppId });
    new cdk.CfnOutput(this, 'UploadsBucket', { value: uploads.bucketName });
  }
}
