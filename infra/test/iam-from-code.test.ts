// M19-T30: a Lambda role's actions are compared with the AWS SDK commands its handler can reach, instead of a list
// copied by hand into a test. For each deployed function:
//   - the handler's bundle is scanned (test/sdk-commands.ts: the import graph of backend/src/handlers/<part>.ts, the
//     `new XCommand(` calls of the source files that survive tree-shaking);
//   - every reachable command needs its IAM action(s) in the synthesised role, unless the command is listed in
//     NOT_CALLED with a reason;
//   - every action of the role (Allow statements, besides the logs) needs a reachable command that explains it,
//     unless the action is listed in NOT_FROM_A_COMMAND with a reason.
// The scan works on whole source files, so it over-approximates: a repository file shared by several handlers brings
// all its commands to each. NOT_CALLED is where a human says "reachable through a shared file, not called by this
// handler, not granted on purpose". A new command that is neither granted nor listed fails the test; so does a
// list entry that no longer applies (stale).
import { Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { STAGES } from '../src/config.ts';
import type { BackendHandler } from '../src/functions.ts';
import { testApp } from './helpers.ts';
import { commandsIn, reachableSourceFiles } from './sdk-commands.ts';

interface Rule {
  /** All of these actions are needed. */
  readonly requires?: readonly string[];
  /** At least one of these is needed (a transaction needs the action of each of its items). */
  readonly requiresAny?: readonly string[];
  /** Actions this command also explains (besides `requires`). */
  readonly explains?: readonly string[];
}

const DDB_ITEM_ACTIONS = ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem'];

/** The IAM action(s) of every SDK command the backend uses (a command that is not here fails the test: add it). */
const COMMANDS: Readonly<Record<string, Rule>> = {
  GetCommand: { requires: ['dynamodb:GetItem'] },
  QueryCommand: { requires: ['dynamodb:Query'] },
  ScanCommand: { requires: ['dynamodb:Scan'] },
  PutCommand: { requires: ['dynamodb:PutItem'] },
  UpdateCommand: { requires: ['dynamodb:UpdateItem'] },
  DeleteCommand: { requires: ['dynamodb:DeleteItem'] },
  BatchGetCommand: { requires: ['dynamodb:BatchGetItem'] },
  BatchWriteCommand: { requires: ['dynamodb:BatchWriteItem'] },
  TransactWriteCommand: { requiresAny: DDB_ITEM_ACTIONS, explains: DDB_ITEM_ACTIONS },
  GetObjectCommand: { requires: ['s3:GetObject'] },
  PutObjectCommand: { requires: ['s3:PutObject'] },
  DeleteObjectCommand: { requires: ['s3:DeleteObject'], explains: ['s3:DeleteObjectVersion'] },
  ListObjectVersionsCommand: { requires: ['s3:ListBucketVersions'] },
  GetParameterCommand: { requires: ['ssm:GetParameter'] },
  SendMessageCommand: { requires: ['sqs:SendMessage'] },
  AdminDeleteUserCommand: { requires: ['cognito-idp:AdminDeleteUser'] },
  CreateIdentityProviderCommand: { requires: ['cognito-idp:CreateIdentityProvider'] },
  DeleteIdentityProviderCommand: { requires: ['cognito-idp:DeleteIdentityProvider'] },
  DescribeIdentityProviderCommand: { requires: ['cognito-idp:DescribeIdentityProvider'] },
  UpdateIdentityProviderCommand: { requires: ['cognito-idp:UpdateIdentityProvider'] },
  ConverseCommand: { requires: ['bedrock:InvokeModel'] },
};

/** The handler file behind each deployed function (a function has the name of its handler file). */
const PARTS: readonly BackendHandler[] = [
  'api',
  'health',
  'pictures',
  'apple-idp',
  'nightly-aggregates',
  'admin-read',
  'admin-capture',
  'admin-capture-worker',
  'highlight-daily',
  'admin-highlight',
  'admin-tutorials',
  'admin-write',
  'tutorials-read',
  'coach',
];

/** Handler files that no function deploys yet. A handler that is in neither list fails the test. */
const NOT_DEPLOYED: Readonly<Record<string, string>> = {
};

const SHARED = 'reachable through a shared repository or store file, but not called by this handler; not granted on purpose';

/** Reachable, not granted. One reason per command. Stale entries fail the test. */
const NOT_CALLED: Readonly<Partial<Record<BackendHandler, Readonly<Record<string, string>>>>> = {
  api: { ScanCommand: `${SHARED} (repository/index.ts re-exports scan.ts, which only the nightly rebuild calls)` },
  pictures: {
    AdminDeleteUserCommand: SHARED,
    BatchGetCommand: SHARED,
    BatchWriteCommand: SHARED,
    DeleteCommand: SHARED,
    DeleteObjectCommand: SHARED,
    ListObjectVersionsCommand: SHARED,
    PutCommand: SHARED,
    QueryCommand: SHARED,
    ScanCommand: SHARED,
  },
  'nightly-aggregates': { BatchGetCommand: SHARED, GetCommand: SHARED, QueryCommand: SHARED, UpdateCommand: SHARED },
  'admin-read': {
    DeleteObjectCommand: SHARED,
    ListObjectVersionsCommand: SHARED,
    PutCommand: SHARED,
    PutObjectCommand: SHARED,
    TransactWriteCommand: SHARED,
    UpdateCommand: SHARED,
  },
  'admin-capture': { BatchGetCommand: SHARED, BatchWriteCommand: SHARED },
  'admin-capture-worker': {
    BatchGetCommand: SHARED,
    BatchWriteCommand: SHARED,
    PutObjectCommand: SHARED,
    SendMessageCommand: SHARED,
    ConverseCommand:
      'nothing grants bedrock:InvokeModel yet by design: the model permission and the spend alarm are added with the model decision (M11-T14; header of src/analysis.ts)',
  },
  'highlight-daily': { DeleteCommand: 'the dev wipe of the look flags (M7-T153) grants DeleteItem on the dev stage only, so prod does not have it' },
  'admin-highlight': { DeleteCommand: SHARED },
  // The role serves the five actions of the admin contract with their dry runs. The four curated routes of the same handler
  // (query of the draft lists, photo deletion of a decided submission) have no API route, and the function gets no PHOTO_BUCKET, so the
  // photo store is not built; each grant comes with the task that routes them.
  'admin-write': {
    DeleteObjectCommand: 'only the curated routes (no API route yet) delete photos; the function has no PHOTO_BUCKET',
    GetObjectCommand: 'only the curated routes (no API route yet) read photos; the function has no PHOTO_BUCKET',
    ListObjectVersionsCommand: 'only the curated routes (no API route yet) list photo versions; the function has no PHOTO_BUCKET',
    PutObjectCommand: 'only the curated routes (no API route yet) copy photos; the function has no PHOTO_BUCKET',
    QueryCommand: 'only the curated routes (no API route yet) list their partitions; the five routed actions use item reads and one transaction',
  },
  'admin-tutorials': { DeleteObjectCommand: SHARED, ListObjectVersionsCommand: SHARED },
  'tutorials-read': { PutCommand: SHARED, PutObjectCommand: SHARED, TransactWriteCommand: SHARED },
  // The coach's role has no read of a list, no batch and no delete: the session record deletion (CoachReviewRepository.deleteAllOf, Query and
  // BatchWrite) and the generic repository are reachable through the barrel, but only the API function (PUT /profile, DELETE /account) calls them.
  coach: { BatchGetCommand: SHARED, BatchWriteCommand: SHARED, DeleteCommand: SHARED, QueryCommand: SHARED },
};

/** NOT_CALLED entries that hold in prod only: in dev the role has the action (the dev wipe), so the entry would be stale. */
const PROD_ONLY = new Set(['highlight-daily DeleteCommand']);

/** Role actions that are not an SDK call of the handler. One reason per action. */
const NOT_FROM_A_COMMAND: Readonly<Partial<Record<BackendHandler, Readonly<Record<string, string>>>>> = {
  'admin-capture-worker': {
    'sqs:ReceiveMessage': 'the SQS event source mapping polls the queue with the function role; the handler makes no SQS call',
    'sqs:DeleteMessage': 'the SQS event source mapping deletes handled messages with the function role; the handler makes no SQS call',
    'sqs:GetQueueAttributes': 'the SQS event source mapping reads the queue attributes with the function role; the handler makes no SQS call',
  },
};

interface Statement {
  readonly Sid?: string;
  readonly Effect: string;
  readonly Action: string | string[];
}
interface Resource {
  readonly Type: string;
  readonly Properties: Record<string, unknown>;
}

const asList = (value: string | string[]): string[] => (Array.isArray(value) ? value : [value]);

describe.each(STAGES)('stage %s: the role of each function against the commands of its handler', (stage) => {
  const core = testApp({ context: { stage } }).stages[0]?.core;
  if (core === undefined) throw new Error(`stage ${stage} missing`);
  const resources = Object.values((Template.fromStack(core).toJSON() as { Resources: Record<string, Resource> }).Resources);
  const scans = new Map<string, string[]>();

  beforeAll(async () => {
    for (const part of [...PARTS, ...Object.keys(NOT_DEPLOYED)]) scans.set(part, commandsIn(await reachableSourceFiles(part)));
  }, 120_000);

  it('knows every handler file: deployed or listed as not deployed', async () => {
    const { readdirSync } = await import('node:fs');
    const handlerDir = new URL('../../backend/src/handlers/', import.meta.url);
    const files = readdirSync(handlerDir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => f.replace(/\.ts$/, ''));
    expect(files.sort()).toEqual([...PARTS, ...Object.keys(NOT_DEPLOYED)].sort());
  });

  it('knows the IAM action of every command the backend source constructs', () => {
    const all = new Set<string>();
    for (const found of scans.values()) for (const c of found) all.add(c);
    expect([...all].filter((c) => COMMANDS[c] === undefined)).toEqual([]);
  });

  it.each(PARTS)('%s: every reachable command has its action, every action has a command', (part) => {
    const role = resources.find((r) => r.Type === 'AWS::IAM::Role' && r.Properties.RoleName === `cupmark-${stage}-${part}`);
    expect(role, `role of ${part}`).toBeDefined();
    const policies = role?.Properties.Policies as { PolicyDocument: { Statement: Statement[] } }[];
    const statements = policies.flatMap((p) => p.PolicyDocument.Statement);
    expect(statements.filter((s) => s.Effect === 'Deny' && s.Sid === undefined)).toEqual([]);
    const granted = new Set(
      statements
        .filter((s) => s.Effect === 'Allow' && s.Sid !== 'Logs')
        .flatMap((s) => asList(s.Action)),
    );
    const commands = scans.get(part) ?? [];
    const notCalled = Object.fromEntries(
      Object.entries(NOT_CALLED[part] ?? {}).filter(([command]) => stage === 'prod' || !PROD_ONLY.has(`${part} ${command}`)),
    );
    const notFromCommand = NOT_FROM_A_COMMAND[part] ?? {};

    // 1. A reachable command without its action.
    const missing: string[] = [];
    for (const command of commands) {
      const rule = COMMANDS[command];
      if (rule === undefined) continue;
      const lacks = (rule.requires ?? []).filter((a) => !granted.has(a));
      const anyMissing = rule.requiresAny !== undefined && !rule.requiresAny.some((a) => granted.has(a));
      if ((lacks.length > 0 || anyMissing) && notCalled[command] === undefined) {
        missing.push(`${command} needs ${anyMissing ? `one of ${(rule.requiresAny ?? []).join(', ')}` : lacks.join(', ')}`);
      }
    }
    expect(missing, `${part}: reachable command without an action (grant it, or list it in NOT_CALLED with a reason)`).toEqual([]);

    // 2. An action without a command.
    const explained = new Set<string>();
    for (const command of commands) {
      const rule = COMMANDS[command];
      for (const a of [...(rule?.requires ?? []), ...(rule?.requiresAny ?? []), ...(rule?.explains ?? [])]) explained.add(a);
    }
    const unexplained = [...granted].filter((a) => !explained.has(a) && notFromCommand[a] === undefined);
    expect(unexplained, `${part}: action without a reachable command (remove it, or list it in NOT_FROM_A_COMMAND with a reason)`).toEqual([]);

    // 3. Stale list entries.
    const stale: string[] = [];
    for (const command of Object.keys(notCalled)) {
      const rule = COMMANDS[command];
      const needed = [...(rule?.requires ?? [])];
      const satisfied = rule !== undefined && needed.every((a) => granted.has(a)) && (rule.requiresAny === undefined || rule.requiresAny.some((a) => granted.has(a)));
      if (!commands.includes(command)) stale.push(`NOT_CALLED ${command}: not reachable any more`);
      else if (satisfied) stale.push(`NOT_CALLED ${command}: its action is granted, remove the entry`);
    }
    for (const action of Object.keys(notFromCommand)) {
      if (!granted.has(action)) stale.push(`NOT_FROM_A_COMMAND ${action}: not granted any more`);
      else if (explained.has(action)) stale.push(`NOT_FROM_A_COMMAND ${action}: a command explains it, remove the entry`);
    }
    expect(stale, part).toEqual([]);
  });

  it('health has no reachable command and no action besides its logs', () => {
    expect(scans.get('health')).toEqual([]);
  });

  it('NOT_CALLED and NOT_FROM_A_COMMAND name only deployed functions, with a reason', () => {
    for (const [part, entries] of [...Object.entries(NOT_CALLED), ...Object.entries(NOT_FROM_A_COMMAND)]) {
      expect(PARTS as readonly string[], part).toContain(part);
      for (const [name, reason] of Object.entries(entries)) expect(reason.length, `${part} ${name}`).toBeGreaterThan(20);
    }
    expect(SHARED.length).toBeGreaterThan(20);
  });
});
