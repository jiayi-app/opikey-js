/** Errors thrown by the OPIKey SDK. Every error has a stable `code`; some also carry a plain `fix`. */
export type Details=Record<string,string|number|boolean|null>;

/** What to do about each error, kept in the SDK so messages never depend on response text. */
const FIXES:Record<string,{fix:string;docs?:string}>={
 key_paused:{fix:'Resume the key in OPIKey → OPI Keys → this key.'},
 device_not_approved:{fix:'Approve this computer for this OPI key: opi login.'},
 device_invalid:{fix:'This computer\'s approval has expired or was removed. Run opi login.'},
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

/** The key is paused. */
export class OpiKeyPausedError extends OpiError{}
/** This computer isn't approved for the key, or its approval expired. */
export class OpiDeviceError extends OpiError{}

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
 ai_mode_unavailable:'AI mode is temporarily unavailable. Nothing was charged.',vault_write_not_allowed:'This connection can\'t add APIs to the Vault. Use an approved computer (opi login).',vault_replace_not_allowed:'Apps can add keys to the Vault but can\'t replace them.',invalid_request:'The request is not valid.',
 device_not_approved:'This computer isn\'t approved for this OPI key.',device_invalid:'This computer\'s approval is no longer valid.',

};
/** Error codes that OPIKey itself returns. Any other error on an exact call is the provider's own response. */
export const OPIKEY_CODES=new Set([...Object.keys(safeMessages),'approval_required','check_held','security_blocked','response_blocked_injection','safety_check_blocked']);

export function typedError(code:string,status:number,details:Details):OpiError{
 if(code==='approval_required'||code==='check_held')return new OpiApprovalRequiredError(code,status,typeof details['approval_id']==='string'?details['approval_id']:'',details);
 if(code==='security_blocked'||code==='response_blocked_injection'||code==='safety_check_blocked')return new OpiSecurityBlockedError(code,status,typeof details['incident_id']==='string'?details['incident_id']:null,details);
 const Klass=
  code==='key_paused'?OpiKeyPausedError:code==='device_not_approved'||code==='device_invalid'?OpiDeviceError
  :code==='encryption_unavailable'?OpiEncryptionUnavailableError:status===402||code==='insufficient_credits'||code==='insufficient_balance'?OpiInsufficientCreditsError
  :code==='budget_exhausted'||code==='calls_exhausted'||code==='call_limit_reached'?OpiBudgetExhaustedError
  :code==='confirmation_invalid'?OpiConfirmationError:code==='feature_paused'?OpiFeaturePausedError:code==='ai_mode_unavailable'?OpiAiUnavailableError
  :status===401?OpiAuthError:status===429?OpiRateLimitError:status===403?OpiForbiddenError:OpiError;
 return new Klass(code,status,safeMessages[code]??'OPIKey request failed.',details);
}
