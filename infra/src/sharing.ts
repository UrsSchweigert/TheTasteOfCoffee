// The sharing switch (ADR 0102 point 8): one standard parameter, created `off` in every stage.
// While it is not exactly `on`, the server behaves as before (opt-in, no `sharing` state).
// Only the API function (it serves /profile) and the nightly rebuild may read it, each by its
// exact ARN with `ssm:GetParameter`. Turning it on is a human act (dev for tests; prod only after
// the owner says go); a deploy never rewrites a value that was changed by hand because the
// template value does not change.

import { Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { StageName } from './config.ts';

export const SHARING_SWITCH_OFF_VALUE = 'off';
/** The environment variable that holds the parameter's name (never its value). */
export const SHARING_SWITCH_ENV = 'SHARING_SWITCH_PARAMETER';

export function sharingSwitchParameter(stage: StageName): string {
  return `/cupmark/${stage}/sharing-enabled`;
}

/** The switch parameter: standard tier, created off in every stage (never a SecureString: it is not a secret). */
export function createSharingSwitch(scope: Construct, stage: StageName): ssm.StringParameter {
  return new ssm.StringParameter(scope, 'SharingSwitch', {
    parameterName: sharingSwitchParameter(stage),
    stringValue: SHARING_SWITCH_OFF_VALUE,
    tier: ssm.ParameterTier.STANDARD,
    description: 'Cupmark sharing switch (ADR 0102 point 8): the new sharing rule applies only while the value is exactly "on"',
  });
}

/** One read of this one parameter, no other SSM action. */
export function sharingSwitchReadStatement(scope: Construct, stage: StageName): iam.PolicyStatement {
  return new iam.PolicyStatement({
    sid: 'SharingSwitch',
    actions: ['ssm:GetParameter'],
    resources: [
      Stack.of(scope).formatArn({
        service: 'ssm',
        resource: 'parameter',
        // formatArn adds the slash; the parameter name starts with one.
        resourceName: sharingSwitchParameter(stage).slice(1),
      }),
    ],
  });
}
