import {questionLimit} from './question-round.mjs';
import {canonicalHash, HASH_TEXT} from '../../identity.mjs';
import {splitInputClauses} from '../drafting/draft-schema.mjs';
import {exactQuestionAnswerContext} from './question-answer-context.mjs';

export const initialIntakeIntent = 'confirm-intake';
const schema = 'aisep-hci-initial-intake/1';
const questions = Object.freeze([
  {id: 'scope', text: 'What should the first version cover?', required: true, options: [
    {id: 'core', label: 'Core workflow first', text: 'Start with the core workflow in my request and defer optional extensions.'},
    {id: 'full', label: 'Full requested workflow', text: 'Cover the full workflow described in my request without adding unrelated work.'},
  ]},
  {id: 'access', text: 'How should people share the work?', required: true, options: [
    {id: 'multi-role', label: 'Separate responsibilities', text: 'Use separate roles for workflow responsibilities and restrict each role to the records and actions it needs.'},
    {id: 'single-operator', label: 'One operator role', text: 'Start with one operator role for the workflow described in my request.'},
  ]},
  {id: 'rules', text: 'How should unresolved exceptions be handled?', required: true, options: [
    {id: 'human-review', label: 'Require human review', text: 'Keep unresolved exceptions pending for human review before the workflow proceeds.'},
    {id: 'block-until-resolved', label: 'Block until resolved', text: 'Block the affected workflow step until its unresolved exception has been corrected.'},
  ]},
]);
const scopeEvidence = /从[^。；\n]{1,60}到|(?:不在|纳入|不含|不包括|覆盖|包含|排除)[^。；\n]{2,60}|(?:申请|下单|接单|采购|借书|借阅|登记|领取|入库|领用)[^。；\n]{0,20}(?:归还|收货|发货|审批|完成|归档|出库)|\b(?:starts? with|ends? with|from .+ to .+|out of scope)\b/iu;
const accessEvidence = /(?:员|人|者|主管|财务|客服|仓库)(?:可以|负责|仅|只|不得)|只[能可准]|可(?:以)?(?:查|看|读|写|修改)|授权[^。；\n]{2,60}|\b(?:only .+ can|may (?:read|edit|view|create)|(?:role|permission).+\b(?:can|may|cannot)\b)\b/iu;
const rulesEvidence = /(?:必须|至少|最多|不得|限制为|超过|拒绝|允许|禁止)[^。；\n]{1,60}|\b(?:must|at (?:least|most)|cannot|reject|limited to)\s+\S+/iu;
const placeholder = /(?:待填写|待补充|未填写|尚未提供|空白|占位|填写说明|模板字段|后续确定)|\b(?:to be (?:completed|filled|provided|decided)|not yet (?:filled|specified)|placeholder|blank field|tbd)\b/iu;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u;

function fail(status, code, message) {
  return Object.assign(new Error(message), {status, code});
}

export function initialIntakeQuestions(text, userMaterials = []) {
  const clauses = splitInputClauses(text);
  const sentenceEndings = text.match(/[.!?](?=\s|$)/gu) ?? [];
  const brief = clauses.length <= 1 && sentenceEndings.length <= 1 && text.trim().length <= 120;
  const materialClauses = userMaterials.flatMap(material => splitInputClauses(material.text));
  const evidenceClauses = [...(brief ? [] : clauses), ...materialClauses].filter(clause => !placeholder.test(clause.text));
  const evidence = [scopeEvidence, accessEvidence, rulesEvidence];
  return structuredClone(questions.filter((_, index) => !evidenceClauses.some(clause => evidence[index].test(clause.text))));
}

export function buildInitialIntake(input) {
  const {questions}=input;
  if(!Array.isArray(questions)||!questions.length||questions.length>questionLimit||new Set(questions.map(q=>q.id)).size!==questions.length)
    throw fail(400,'INITIAL_INTAKE_QUESTIONS_INVALID','Use one to four distinct questions in a new round.');
  return frozenIntake(input);
}
// Old saved cards may contain five business questions and an image. Do not rewrite their hashes.
function frozenIntake({projectId, requestId, inputHash, questions, frozenContext}) {
  const content = {schema, projectId: projectId ?? null, requestId, questions};
  return {...content, hash: canonicalHash({...content, inputHash, frozenContext})};
}

export function parseInitialIntakeConfirmation(body) {
  const permitted = ['intent', 'requestId', 'intakeRequestId', 'intakeHash', 'answers', 'images', 'imageDescriptions'];
  if (Object.keys(body).some(key => !permitted.includes(key)) || typeof body.intakeRequestId !== 'string' ||
      !idPattern.test(body.intakeRequestId) || typeof body.intakeHash !== 'string' || !HASH_TEXT.test(body.intakeHash)) {
    throw fail(400, 'INITIAL_INTAKE_CONFIRMATION_INVALID', 'Submit the questionnaire request ID and hash with its answers.');
  }
  // Allow historical answers here. The saved card below defines the exact allowed IDs and count.
  if (!Array.isArray(body.answers) || body.answers.length > 6 || body.answers.some(answer =>
      !answer || typeof answer !== 'object' || Array.isArray(answer) || Object.keys(answer).length !== 2 ||
      typeof answer.questionId !== 'string' || typeof answer.text !== 'string' || answer.text.includes('\0') || answer.text.length > 20000)) {
    throw fail(400, 'INITIAL_INTAKE_ANSWERS_INVALID', 'Each answer needs a valid question ID and a text value.');
  }
  return {intakeHash: body.intakeHash, answers: body.answers.map(({questionId, text}) => ({questionId, text}))};
}

export function requireInitialIntakeConfirmation({original, input, projectId, hasSpace}) {
  if (original?.status !== 'intake-clarification' || !original.initialIntake || !original.result?.intake) {
    throw fail(409, 'INITIAL_INTAKE_UNKNOWN', 'The initial questionnaire could not be found in this project.');
  }
  const {intake} = original.result;
  const expected = frozenIntake({projectId, requestId: original.requestId, inputHash: canonicalHash(original.payload),
    questions: intake.questions, frozenContext: original.initialIntake});
  if (intake.projectId !== expected.projectId || intake.schema !== expected.schema || intake.requestId !== expected.requestId ||
      intake.hash !== expected.hash || input.intakeHash !== expected.hash || original.text !== (original.payload.text ?? '')) {
    throw fail(409, 'INITIAL_INTAKE_STALE', 'The questionnaire is stale. Reopen it from the project conversation.');
  }
  if (intake.confirmedByRequestId && intake.confirmedByRequestId !== input.requestId) {
    throw fail(409, 'INITIAL_INTAKE_ALREADY_CONFIRMED', 'This questionnaire already has a confirmation request.');
  }
  if (hasSpace) throw fail(409, 'INITIAL_INTAKE_STALE', 'The project already has a working requirement space.');
  const ids = new Set(intake.questions.map(question => question.id));
  const answers = new Map(input.answers.map(answer => [answer.questionId, answer.text]));
  if (answers.size > intake.questions.length || answers.size !== input.answers.length || [...answers.keys()].some(id => !ids.has(id))) {
    throw fail(400, 'INITIAL_INTAKE_ANSWERS_INVALID', 'Use the current question IDs and submit each answer once.');
  }
  if (intake.questions.some(question => question.required && !answers.get(question.id)?.trim())) {
    throw fail(400, 'INITIAL_INTAKE_ANSWERS_INCOMPLETE', 'Answer each required question before generating a draft.');
  }
  for (const [questionId, text] of answers) {
    if (splitInputClauses(text).length === 0) {
      throw fail(400, 'INITIAL_INTAKE_ANSWERS_INVALID', `Please give a complete answer for ${questionId} so it can be recorded as a requirement clause.`);
    }
  }
  const sourceLength = [original.text, ...original.initialIntake.userMaterials.map(material => material.text), ...answers.values()]
    .filter(text => text.trim()).join('\n').length;
  if (sourceLength > 20000) throw fail(400, 'INITIAL_INTAKE_ANSWERS_INVALID', 'The original request and answers exceed the 20,000 character source limit.');
  return original;
}

export function initialIntakeSources(original, answers) {
  const answerSourceId = original.initialIntake?.answerSourceId ?? 'source.user.intakeAnswers';
  const questionSourceId = original.initialIntake?.questionSourceId ?? 'knowledge.intake.questions';
  const answerText = new Map(answers.map(({questionId, text}) => [questionId, text]));
  const intake = original.result.intake;
  const answered = intake.questions.filter(question => answerText.has(question.id));
  let answerOffset = 0;
  const answerSpans = answered.map(({id}) => {
    const answerEnd = answerOffset + answerText.get(id).length;
    const entry = {questionId: id, start: answerOffset, end: answerEnd};
    answerOffset = answerEnd + 1;
    return entry;
  });
  const answerSource = {id: answerSourceId, text: answered.map(({id}) => answerText.get(id)).join('\n')};
  return {
    userMessages: [answerSource],
    questions: [exactQuestionAnswerContext({id: questionSourceId, requestId: intake.requestId,
      answerSource, questions: answered, answerSpans})],
  };
}
