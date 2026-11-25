#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { MooMooStack } from '../lib/moomoo-stack';

const app = new cdk.App();
const ctx = (key: string) => app.node.tryGetContext(key) as string;

const alertEmail = ctx('alertEmail');
if (!alertEmail) {
  throw new Error('Set the email for spending alerts: cdk deploy -c alertEmail=you@example.com');
}

new MooMooStack(app, 'MooMoo', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: ctx('region') ?? process.env.CDK_DEFAULT_REGION,
  },
  githubRepo: ctx('githubRepo'),
  githubTokenSecretName: ctx('githubTokenSecretName'),
  databaseSecretName: ctx('databaseSecretName'),
  branch: ctx('branch'),
  alertEmail,
  monthlyBudgetUsd: Number(ctx('monthlyBudgetUsd')),
  tags: { project: 'moomoo', event: 'momo-techday' },
});
