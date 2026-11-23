import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { MooMooStack } from '../lib/moomoo-stack';

// Guards the cost rules: deploys only from `release`, and the spending cap stays in place.
const template = Template.fromStack(
  new MooMooStack(new cdk.App(), 'Test', {
    githubRepo: 'https://github.com/example/repo',
    githubTokenSecretName: 'test/token',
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

  it('cuts off AI and stops the database at 100% of the budget', () => {
    const actions = template.findResources('AWS::Budgets::BudgetsAction');
    const types = Object.values(actions).map((a) => a.Properties.ActionType);
    expect(types.sort()).toEqual(['APPLY_IAM_POLICY', 'RUN_SSM_DOCUMENTS']);
    for (const a of Object.values(actions)) {
      expect(a.Properties.ApprovalModel).toBe('AUTOMATIC');
      expect(a.Properties.ActionThreshold).toEqual({ Type: 'PERCENTAGE', Value: 100 });
    }
  });

  it('uses the smallest database without storage autoscaling', () => {
    template.hasResourceProperties('AWS::RDS::DBInstance', {
      DBInstanceClass: 'db.t4g.micro',
      MaxAllocatedStorage: Match.absent(),
    });
  });
});
