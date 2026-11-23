import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as amplify from 'aws-cdk-lib/aws-amplify';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';

export interface MooMooStackProps extends cdk.StackProps {
  /** HTTPS URL of the GitHub repo Amplify builds from. */
  githubRepo: string;
  /** Secrets Manager secret holding a GitHub token that Amplify uses to read the repo. */
  githubTokenSecretName: string;
  /** Branch that deploys to the public link. */
  branch: string;
}

/**
 * Everything MooMoo needs on AWS:
 * - Amplify Hosting (Next.js SSR), auto-deploying from GitHub on every push to `branch`
 * - Postgres on RDS for Prisma
 * - a private S3 bucket for menu and bill photos
 * - an IAM role the server code runs as, allowed to call Bedrock and use the bucket
 */
export class MooMooStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: MooMooStackProps) {
    super(scope, id, props);

    // ---------- Network: public subnets only, no NAT gateway (keeps cost near zero) ----------
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [{ name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 }],
    });

    // ---------- Database ----------
    // Amplify's SSR compute has no fixed IPs and can't join a VPC, so the database is reachable
    // from the internet. It is protected by a long generated password and TLS-only connections.
    const dbSg = new ec2.SecurityGroup(this, 'DbSg', { vpc, description: 'Postgres for MooMoo' });
    dbSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(5432), 'Postgres over TLS (Amplify has no fixed IPs)');

    const dbUser = 'moomoo_admin';
    const dbName = 'moomoo';
    const engine = rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16_9 });
    const db = new rds.DatabaseInstance(this, 'Db', {
      engine,
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      publiclyAccessible: true,
      securityGroups: [dbSg],
      databaseName: dbName,
      // URL-safe password so it can go straight into DATABASE_URL.
      credentials: rds.Credentials.fromGeneratedSecret(dbUser, {
        secretName: 'moomoo/db',
        excludeCharacters: ' %+~`#$&*()|[]{}:;<>?!\'/@"\\=,^.',
      }),
      parameterGroup: new rds.ParameterGroup(this, 'DbParams', {
        engine,
        parameters: { 'rds.force_ssl': '1' },
      }),
      allocatedStorage: 20,
      maxAllocatedStorage: 50,
      storageEncrypted: true,
      backupRetention: cdk.Duration.days(1),
      deletionProtection: false,
      removalPolicy: cdk.RemovalPolicy.SNAPSHOT,
    });

    const databaseUrl = cdk.Fn.join('', [
      `postgresql://${dbUser}:`,
      db.secret!.secretValueFromJson('password').unsafeUnwrap(),
      '@',
      db.dbInstanceEndpointAddress,
      ':',
      db.dbInstanceEndpointPort,
      `/${dbName}?sslmode=require`,
    ]);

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
        { name: 'AMPLIFY_MONOREPO_APP_ROOT', value: 'apps/web' },
        { name: 'APP_REGION', value: this.region },
        { name: 'S3_BUCKET', value: uploads.bucketName },
        { name: 'DATABASE_URL', value: databaseUrl },
      ],
    });

    const branch = new amplify.CfnBranch(this, 'MainBranch', {
      appId: app.attrAppId,
      branchName: props.branch,
      stage: 'PRODUCTION',
      framework: 'Next.js - SSR',
      enableAutoBuild: true,
    });

    // ---------- Outputs ----------
    new cdk.CfnOutput(this, 'WebUrl', {
      value: cdk.Fn.join('', ['https://', branch.branchName, '.', app.attrDefaultDomain]),
    });
    new cdk.CfnOutput(this, 'AmplifyAppId', { value: app.attrAppId });
    new cdk.CfnOutput(this, 'UploadsBucket', { value: uploads.bucketName });
    new cdk.CfnOutput(this, 'DbEndpoint', { value: db.dbInstanceEndpointAddress });
    new cdk.CfnOutput(this, 'DbSecretArn', { value: db.secret!.secretArn });
  }
}
