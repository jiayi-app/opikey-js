/** Errors thrown by the OPIKey SDK. Every error has a stable `code`; Leak protection errors also carry a plain `fix` and a `docs` link. */
export type Details=Record<string,string|number|boolean|null>;

const DOCS='https://opikey.ai/docs/ringback-reference';
/** What to do about each error, kept in the SDK so messages never depend on response text. */
const FIXES:Record<string,{fix:string;docs?:string}>={
 ringback_not_set_up:{fix:'Set up Leak protection: add the doorbell to your app (opi init, or the setup prompt in OPIKey), publish, set OPIKEY_DOORBELL_URL, then approve the doorbell in OPIKey → your project → OPI Key → Leak protection.',docs:`${DOCS}#ringback_not_set_up`},
 ringback_waiting:{fix:'Approve the doorbell in OPIKey → your project → OPI Key → Leak protection.',docs:`${DOCS}#ringback_waiting`},
 code_missing:{fix:'Leak protection is on for this app, so every call needs a one-time code. Set up the OPIKey SDK with the setup prompt in OPIKey (it finds your database by itself), turn Leak protection off for the app, or run on an approved computer (opi login).',docs:`${DOCS}#code_missing`},
 code_invalid:{fix:'Let the SDK make codes. Codes look like opc_ followed by 43 characters.',docs:`${DOCS}#code_invalid`},
 code_expired:{fix:'More than 60 seconds passed between making the code and calling. Retry the call.',docs:`${DOCS}#code_expired`},
 code_reused:{fix:'Every call needs a new code. Retry the call; the SDK makes a new code each time.',docs:`${DOCS}#code_reused`},
 ringback_rejected:{fix:'Your app did not recognise this call\'s code, so OPIKey paused the key. If it was you, check that the doorbell reads the same code list your app writes to (opi ringback test), then resume the key in OPIKey. If it wasn\'t, rotate the key.',docs:`${DOCS}#ringback_rejected`},
 doorbell_unreachable:{fix:'OPIKey couldn\'t reach your app\'s doorbell, so nothing was sent. Check the app is deployed, then run opi ringback test.',docs:`${DOCS}#doorbell_unreachable`},
 key_paused:{fix:'Resume the key in OPIKey → your project → OPI Key.'},
 device_not_approved:{fix:'Approve this computer for the project: opi login.',docs:`${DOCS}#device_not_approved`},
 device_invalid:{fix:'This computer\'s approval has expired or was removed. Run opi login.',docs:`${DOCS}#device_not_approved`},
 doorbell_url_missing:{fix:'Set OPIKEY_DOORBELL_URL on your server to the public HTTPS address of your doorbell route, or pass { doorbellUrl }.',docs:`${DOCS}#doorbell`},
 invalid_doorbell_url:{fix:'The doorbell address must be a public https:// URL that OPIKey can reach. For local development, run your app with opi dev.',docs:`${DOCS}#doorbell`},
 store_missing:{fix:'The SDK looks for your database in OPIKEY_DATABASE_URL, DATABASE_URL, POSTGRES_URL or SUPABASE_DB_URL. Set OPIKEY_DATABASE_URL if none is there, or pass { store }. On your own computer, use opi dev instead.',docs:`${DOCS}#stores`},
 store_unavailable:{fix:'The SDK couldn\'t use your code list, so the call was not sent. Check OPIKEY_DATABASE_URL, that the opikey_codes table exists, and that the postgres driver is installed (npm install postgres).',docs:`${DOCS}#stores`},
 codes_exhausted:{fix:'This sandbox key has used all of its one-time codes. Create a new sandbox key with more codes.',docs:`${DOCS}#sandbox-keys`},
};

export class OpiError extends Error{
 /** Safe, structured fields from the error response (numbers, booleans and short identifiers only). */
 readonly details:Readonly<Details>;
 /** What to do about it, when known. */
 readonly fix:string|undefined;
 /** Where to read more, when known. */
 readonly docs:string|undefined;
 constructor(readonly code:string,readonly status:number,message='OPIKey request failed.',details:Details={}){
  super(message);this.name=new.target.name;this.details=Object.freeze({...details});
  const f=FIXES[code];this.fix=f?.fix;this.docs=f?.docs;
 }
}
export class OpiAuthError extends OpiError{}
export class OpiForbiddenError extends OpiError{}
export class OpiRateLimitError extends OpiError{}
export class OpiEncryptionUnavailableError extends OpiError{}
export class OpiTimeoutError extends OpiError{}
/** The key's approval rules or AI mode's safety check held the request for the owner. */
export class OpiApprovalRequiredError extends OpiError{constructor(code:string,status:number,readonly approvalId:string,details:Details={}){super(code,status,'Owner approval is required.',details);}}
/** 402: the account's balance has run out. `details.needed` / `details.available` when provided. */
export class OpiInsufficientCreditsError extends OpiError{}
/** 429: this OPI Key's own call or spend limit is used up. */
export class OpiBudgetExhaustedError extends OpiError{}
/** Blocked by OPIKey's built-in rules or AI mode's safety check. `incidentId` points to the entry in Security, when provided. */
export class OpiSecurityBlockedError extends OpiError{constructor(code:string,status:number,readonly incidentId:string|null,details:Details={}){super(code,status,'Blocked by OPIKey\'s built-in rules or AI mode\'s safety check.',details);}}
/** 409: the confirm_id is unknown, already used, expired or for a different input. */
export class OpiConfirmationError extends OpiError{}
/** 410: the feature has been paused. */
export class OpiFeaturePausedError extends OpiError{}
/** 503: the AI model is unavailable. Nothing was charged. */
export class OpiAiUnavailableError extends OpiError{}

// Leak protection
/** Leak protection isn't set up for this key yet (no approved doorbell). */
export class OpiRingbackSetupError extends OpiError{}
/** A doorbell is waiting for the owner's approval in OPIKey. */
export class OpiRingbackWaitingError extends OpiError{}
/** The call's one-time code was missing, malformed, expired or reused. Nothing was sent. */
export class OpiCodeError extends OpiError{}
/** Your doorbell didn't recognise the code. OPIKey refused the call and (by default) paused the key. */
export class OpiRingbackRejectedError extends OpiError{}
/** OPIKey couldn't reach your doorbell. Nothing was sent or charged. */
export class OpiDoorbellUnreachableError extends OpiError{}
/** The key is paused. */
export class OpiKeyPausedError extends OpiError{}
/** This computer isn't approved for the project, or its approval expired. */
export class OpiDeviceError extends OpiError{}
/** Thrown before any request: OPIKEY_DOORBELL_URL isn't set or isn't a public https URL. */
export class OpiDoorbellUrlError extends OpiError{}
/** Thrown before any request: no code store was given, or writing the code failed. */
export class OpiStoreError extends OpiError{}
/** A sandbox key ran out of one-time codes. */
export class OpiCodesExhaustedError extends OpiError{}

/** Same class as `OpiError`, under the name used in the OPIKey docs. */
export const OpiKeyError=OpiError;export type OpiKeyError=OpiError;
/** Same class as `OpiInsufficientCreditsError`, under the name used in the OPIKey docs. */
export const InsufficientCreditsError=OpiInsufficientCreditsError;export type InsufficientCreditsError=OpiInsufficientCreditsError;

export const safeMessages:Record<string,string>={
 invalid_key:'OPI Key is invalid or revoked.',missing_key:'An OPI Key is required.',forbidden:'Access denied.',mode_disabled:'This connection mode is disabled for this key.',
 encryption_unavailable:'Encryption is temporarily unavailable.',insufficient_credits:'Not enough OPIKey balance.',insufficient_balance:'Not enough OPIKey balance.',
 budget_exhausted:'This OPI Key has used its spend limit.',calls_exhausted:'This OPI Key has used its call limit.',call_limit_reached:'This OPI Key has reached its call limit.',
 key_paused:'This OPI Key is paused.',key_expired:'This OPI Key has expired.',rate_limited:'Too many requests. Try again shortly.',not_found:'Not found.',
 browser_origin_blocked:'OPI Keys can\'t be used from browser code. Call OPIKey from your server or agent.',
 confirmation_invalid:'This confirmation is unknown, already used, expired or for a different input.',feature_paused:'This feature is paused.',
 ai_mode_unavailable:'AI mode is temporarily unavailable. Nothing was charged.',vault_write_not_allowed:'This connection can\'t add APIs to the Vault. Use an approved computer (opi login).',invalid_request:'The request is not valid.',
 ringback_not_set_up:'Leak protection isn\'t set up for this key.',ringback_waiting:'A doorbell is waiting for your approval in OPIKey.',
 code_missing:'This call needs a one-time code (OPI-Code).',code_invalid:'The one-time code is malformed.',code_expired:'The one-time code expired before the call reached OPIKey.',code_reused:'This one-time code was already used.',
 ringback_rejected:'This call wasn\'t confirmed by your app. The key is paused.',doorbell_unreachable:'OPIKey couldn\'t reach your app\'s doorbell, so nothing was sent.',
 device_not_approved:'This computer isn\'t approved for this project.',device_invalid:'This computer\'s approval is no longer valid.',
 temporary_key_cannot_create_keys:'A temporary key cannot create keys.',temporary_key_access_exceeded:'The selected APIs exceed the project key\'s access.',invalid_deadline:'The deadline is not allowed.',
};
/** Error codes that OPIKey itself returns. Any other error on an exact call is the provider's own response. */
export const OPIKEY_CODES=new Set([...Object.keys(safeMessages),'approval_required','check_held','security_blocked','response_blocked_injection','safety_check_blocked']);

export function typedError(code:string,status:number,details:Details):OpiError{
 if(code==='approval_required'||code==='check_held')return new OpiApprovalRequiredError(code,status,typeof details['approval_id']==='string'?details['approval_id']:'',details);
 if(code==='security_blocked'||code==='response_blocked_injection'||code==='safety_check_blocked')return new OpiSecurityBlockedError(code,status,typeof details['incident_id']==='string'?details['incident_id']:null,details);
 const Klass=
  code==='ringback_not_set_up'?OpiRingbackSetupError:code==='ringback_waiting'?OpiRingbackWaitingError
  :code==='code_missing'||code==='code_invalid'||code==='code_expired'||code==='code_reused'?OpiCodeError
  :code==='ringback_rejected'?OpiRingbackRejectedError:code==='doorbell_unreachable'?OpiDoorbellUnreachableError
  :code==='key_paused'?OpiKeyPausedError:code==='device_not_approved'||code==='device_invalid'?OpiDeviceError
  :code==='encryption_unavailable'?OpiEncryptionUnavailableError:status===402||code==='insufficient_credits'||code==='insufficient_balance'?OpiInsufficientCreditsError
  :code==='budget_exhausted'||code==='calls_exhausted'||code==='call_limit_reached'?OpiBudgetExhaustedError
  :code==='confirmation_invalid'?OpiConfirmationError:code==='feature_paused'?OpiFeaturePausedError:code==='ai_mode_unavailable'?OpiAiUnavailableError
  :status===401?OpiAuthError:status===429?OpiRateLimitError:status===403?OpiForbiddenError:OpiError;
 return new Klass(code,status,safeMessages[code]??'OPIKey request failed.',details);
}
