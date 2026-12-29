import { DefaultStackSynthesizer, PermissionsBoundary, Stack, Stage, Tags } from 'aws-cdk-lib';
import type { Environment, StackProps, StageProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import {
  BOOTSTRAP_QUALIFIER,
  PERMISSIONS_BOUNDARY_NAME,
  PROJECT_TAG_KEY,
  PROJECT_TAG_VALUE,
  REGION,
  STAGE_SETTINGS,
  stackName,
} from './config.ts';
import type { StageName, StageSettings } from './config.ts';
import { CupmarkOperationalAlarms } from './alarms.ts';
import { CupmarkAwinScan } from './awin-scan.ts';
import { CupmarkBudget } from './budget.ts';
import { CupmarkHighlightDaily } from './highlight-daily.ts';
import { CupmarkNightly } from './nightly.ts';
import { CupmarkAdmin } from './admin.ts';
import { CupmarkApi } from './api.ts';
import type { BackendSettings, OpenFoodFactsSettings } from './api.ts';
import { CupmarkData } from './data.ts';
import { CupmarkExport } from './export.ts';
import { CupmarkIdentity } from './identity.ts';
import { CupmarkSite } from './site.ts';
import type { SiteCustomDomain } from './site.ts';

export interface CupmarkStageProps {
  readonly stage: StageName;
  /** Target account id, or undefined for an account-agnostic synth. */
  readonly account?: string | undefined;
  /** OFF_CONTACT and OFF_LOOKUP_CAP of the API function (ADR 0019); none by default. */
  readonly openFoodFacts?: OpenFoodFactsSettings;
  /** SUBSCRIPTION_PRODUCTS, PLACEMENT_DAILY_CAP, FEEDBACK_DAILY_LIMIT of the API function; none by default. */
  readonly backend?: BackendSettings;
  /** Prod only (M18-T7): the companion site's apex and `www` names and the existing certificate. */
  readonly siteCustomDomain?: SiteCustomDomain | undefined;
  /** Tests only: replaces STAGE_SETTINGS[stage] (the flags change through a pull request, not at deploy). */
  readonly settings?: StageSettings;
}

/**
 * Every stack of the app extends this: the Cupmark bootstrap qualifier (ADR 0002),
 * the `cupmark-<stage>-<part>` name, stack tags and termination protection. The region
 * comes from the enclosing CupmarkStage.
 */
export class CupmarkStack extends Stack {
  public readonly cupmarkStage: StageName;

  public constructor(scope: Construct, id: string, stage: StageName, part: string, props: StackProps = {}) {
    super(scope, id, {
      ...props,
      stackName: stackName(stage, part),
      synthesizer: new DefaultStackSynthesizer({ qualifier: BOOTSTRAP_QUALIFIER }),
      terminationProtection: true,
      // Stack tags must be explicit (feature flag @aws-cdk/core:explicitStackTags);
      // CloudFormation copies them to every resource that supports tags.
      tags: { ...props.tags, [PROJECT_TAG_KEY]: PROJECT_TAG_VALUE, stage },
    });
    this.cupmarkStage = stage;
  }
}

/**
 * One deployment environment (dev or prod). Nothing is shared between stages: each
 * stage owns all its stacks and resources. Every IAM role created inside gets the
 * CupmarkBoundary permissions boundary, which CupmarkCfnExecution requires.
 */
export class CupmarkStage extends Stage {
  public readonly cupmarkStage: StageName;
  /** The stage's stack: table and buckets (M1-T1), identity and API (M1-T2). */
  public readonly core: CupmarkStack;
  public readonly data: CupmarkData;
  public readonly identity: CupmarkIdentity;
  public readonly api: CupmarkApi;
  /** The admin pool, authorizer, read function and API (M4-T38). */
  public readonly admin: CupmarkAdmin;
  /** The companion site's hosting (ADR 0094, M18-T2). */
  public readonly site: CupmarkSite;
  public readonly weeklyExport: CupmarkExport;
  public readonly nightly: CupmarkNightly;
  /** The daily Highlight lists (ADR 0095, M7-T146). */
  public readonly highlightDaily: CupmarkHighlightDaily;
  /** The daily Awin scan of the deals (ADR 0121). */
  public readonly awinScan: CupmarkAwinScan;
  /** Present only when `failureAlarms.enabled` (M19-T10, M19-T11). */
  public readonly alarms: CupmarkOperationalAlarms | undefined;
  public readonly budget: CupmarkBudget | undefined;

  public constructor(scope: Construct, props: CupmarkStageProps) {
    const env: Environment =
      props.account === undefined ? { region: REGION } : { account: props.account, region: REGION };
    const stageProps: StageProps = {
      env,
      permissionsBoundary: PermissionsBoundary.fromName(PERMISSIONS_BOUNDARY_NAME),
    };
    super(scope, props.stage, stageProps);
    this.cupmarkStage = props.stage;

    this.core = new CupmarkStack(this, 'core', props.stage, 'core', {
      description: `Cupmark ${props.stage}: core resources`,
    });
    this.data = new CupmarkData(this.core, 'Data', { stage: props.stage });
    this.identity = new CupmarkIdentity(this.core, 'Identity', { stage: props.stage });
    this.api = new CupmarkApi(this.core, 'Api', {
      stage: props.stage,
      data: this.data,
      userPool: this.identity.userPool,
      appClient: this.identity.appClient,
      openFoodFacts: props.openFoodFacts ?? {},
      backend: props.backend ?? {},
    });

    this.admin = new CupmarkAdmin(this.core, 'Admin', { stage: props.stage, data: this.data });

    this.site = new CupmarkSite(this.core, 'Site', { stage: props.stage, customDomain: props.siteCustomDomain });

    this.weeklyExport = new CupmarkExport(this.core, 'Export', { stage: props.stage, data: this.data });
    this.nightly = new CupmarkNightly(this.core, 'Nightly', {
      stage: props.stage,
      data: this.data,
      jobsGroup: this.weeklyExport.group,
      settings: props.settings ?? STAGE_SETTINGS[props.stage],
    });
    this.highlightDaily = new CupmarkHighlightDaily(this.core, 'HighlightDaily', {
      stage: props.stage,
      data: this.data,
      jobsGroup: this.weeklyExport.group,
      settings: props.settings ?? STAGE_SETTINGS[props.stage],
      alertsTopic: this.nightly.alertsTopic,
    });

    this.awinScan = new CupmarkAwinScan(this.core, 'AwinScan', {
      stage: props.stage,
      data: this.data,
      jobsGroup: this.weeklyExport.group,
      settings: props.settings ?? STAGE_SETTINGS[props.stage],
    });

    // M19-T10, M19-T11: operational alarms and the cost budget, only with the stage flag (the topic exists only then).
    const alertsTopic = this.nightly.alertsTopic;
    if (alertsTopic !== undefined) {
      this.alarms = new CupmarkOperationalAlarms(this.core, 'OperationalAlarms', {
        stage: props.stage,
        topic: alertsTopic,
        functionsScope: this.core,
        apis: [
          { part: 'api', httpApi: this.api.httpApi, stage: this.api.stage },
          { part: 'admin-api', httpApi: this.admin.httpApi, stage: this.admin.stage },
        ],
        deadLetterQueue: this.admin.capture.analysis.deadLetterQueue,
        coachLogGroup: this.api.coachFunction.logGroup,
        apiLogGroup: this.api.apiFunction.logGroup,
        // The handlers that call createAudit with `log` to console (backend/src/handlers): api, nightly-aggregates, admin-capture, admin-capture-worker.
        auditLogGroups: [
          { part: 'api', logGroup: this.api.apiFunction.logGroup },
          { part: 'nightly-aggregates', logGroup: this.nightly.function.logGroup },
          { part: 'admin-capture', logGroup: this.admin.capture.captureFunction.logGroup },
          { part: 'admin-capture-worker', logGroup: this.admin.capture.analysis.worker.logGroup },
        ],
      });
      this.budget = new CupmarkBudget(this.core, 'Budget', { stage: props.stage, topic: alertsTopic });
    }

    // Resource tags (in the template), on top of the stack tags above.
    Tags.of(this).add(PROJECT_TAG_KEY, PROJECT_TAG_VALUE);
    Tags.of(this).add('stage', props.stage);
  }
}
