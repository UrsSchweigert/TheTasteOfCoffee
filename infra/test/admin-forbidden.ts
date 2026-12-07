/** Actions and services the admin read function's role must never name (M4-T38). */
export const FORBIDDEN_FOR_TEST: readonly string[] = [
  'dynamodb:PutItem',
  'dynamodb:UpdateItem',
  'dynamodb:DeleteItem',
  'dynamodb:BatchWriteItem',
  'dynamodb:Scan',
  'dynamodb:BatchGetItem',
  'dynamodb:TransactWriteItems',
  's3:',
  'ssm:',
  'cognito-idp:',
  'kms:',
  'secretsmanager:',
  'lambda:',
  'sts:',
  'iam:',
];
