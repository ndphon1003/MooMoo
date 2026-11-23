#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { MooMooStack } from '../lib/moomoo-stack';

const app = new cdk.App();
const ctx = (key: string) => app.node.tryGetContext(key) as string;

new MooMooStack(app, 'MooMoo', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: ctx('region') ?? process.env.CDK_DEFAULT_REGION,
  },
  githubRepo: ctx('githubRepo'),
  githubTokenSecretName: ctx('githubTokenSecretName'),
  branch: ctx('branch'),
  tags: { project: 'moomoo', event: 'momo-techday' },
});
