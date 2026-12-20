import {hash} from './hash.mjs';

const fields=['id','version','commandIds','inputSchemaRef','outputSchemaRef','effectProtocolRef','effectCapabilityIds','postconditionIds','implementationHash'];
const text=x=>typeof x==='string'&&x.length>0;
const unique=x=>Array.isArray(x)&&x.length>0&&x.every(text)&&new Set(x).size===x.length;
function freeze(x){if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;}
export const QUOTATION_PROTOCOL=freeze({id:'protocol.quotation.convert',version:'1',commandIds:['quote.convert'],inputSchemaRef:'quotation-convert-input/1',outputSchemaRef:'quotation-command-result/1',effectProtocolRef:'quotation-effects/1',effectCapabilityIds:['createOrder','linkQuoteOrder','incrementSequence','appendBusinessEvent','registerRequest'],postconditionIds:['quote-order-linked','fresh-conversion-once','reuse-no-business-effects','request-recorded'],implementationHash:'quotation-fixed-protocol/1'});
export function validateCommandProtocol(protocol){
 return !!protocol&&typeof protocol==='object'&&!Array.isArray(protocol)&&Object.keys(protocol).length===fields.length&&fields.every(key=>Object.hasOwn(protocol,key))&&['id','version','inputSchemaRef','outputSchemaRef','effectProtocolRef','implementationHash'].every(key=>text(protocol[key]))&&['commandIds','effectCapabilityIds','postconditionIds'].every(key=>unique(protocol[key]));
}
/** Registry is supplied by trusted code, never by candidate annotations. */
export function resolveCommandProtocol(commandId,protocols){
 const registered=protocols?.get?.(commandId);
 if(commandId==='quote.convert')return registered&&(!validateCommandProtocol(registered)||hash(registered)!==hash(QUOTATION_PROTOCOL))?null:QUOTATION_PROTOCOL;
 return validateCommandProtocol(registered)&&registered.commandIds.includes(commandId)?structuredClone(registered):null;
}
export const protocolPin=protocol=>({id:protocol.id,version:protocol.version,contentHash:hash(protocol)});
