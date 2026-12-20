import {previewTest} from './preview-test.mjs';
await previewTest(async()=>{},async({r})=>console.log(r.text,r.start.guide.rows.filter(x=>/exampleChange|unverifiedClause/.test(x.key))));
