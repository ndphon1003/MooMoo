import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { MooMooStack } from '../lib/moomoo-stack';

// Guards the cost rules: deploys only from `release`, the spending cap stays in place,
// and the database is Supabase (no RDS to pay for).
const template = Template.fromStack(
  new MooMooStack(new cdk.App(), 'Test', {
    githubRepo: 'https://github.com/example/repo',
    githubTokenSecretName: 'test/token',
    databaseSecretName: 'test/supabase',
    branch: 'release',
    alertEmail: 'alerts@example.com',
    monthlyBudgetUsd: 20,
  }),
);

describe('MooMoo stack', () => {
  it('deploys only the release branch', () => {
    template.resourceCountIs('AWS::Amplify::Branch', 1);
    template.hasResourceProperties('AWS::Amplify::Branch', { BranchName: 'release' });
  });

  it('has a monthly budget with alerts', () => {
    template.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ TimeUnit: 'MONTHLY', BudgetLimit: { Amount: 20, Unit: 'USD' } }),
    });
  });

  it('cuts off AI and uploads at 100% of the budget', () => {
    const actions = Object.values(template.findResources('AWS::Budgets::BudgetsAction'));
    expect(actions.map((a) => a.Properties.ActionType)).toEqual(['APPLY_IAM_POLICY']);
    expect(actions[0].Properties.ApprovalModel).toBe('AUTOMATIC');
    expect(actions[0].Properties.ActionThreshold).toEqual({ Type: 'PERCENTAGE', Value: 100 });
  });

  it('uses Supabase instead of RDS, with both connection strings from Secrets Manager', () => {
    template.resourceCountIs('AWS::RDS::DBInstance', 0);
    template.resourceCountIs('AWS::EC2::VPC', 0);
    const [app] = Object.values(template.findResources('AWS::Amplify::App'));
    const env = JSON.stringify(app.Properties.EnvironmentVariables);
    expect(env).toContain('test/supabase:SecretString:DATABASE_URL');
    expect(env).toContain('test/supabase:SecretString:DIRECT_URL');
  });
});
