// The server and the browser use the same register.mjs. Resolve its relative
// import through the existing browser alias, including on older running servers.
export {rowExpression} from './worksheet.js';
