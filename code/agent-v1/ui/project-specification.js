import {el, markdown} from './dom.js';

export function renderProjectSpecification(source, acceptance) {
  const content = typeof source === 'string' ? source.trim() : '';
  const hasContent = content.split(/\r?\n/).some(line => line.trim() && !/^\s*#{1,6}\s/.test(line));
  return el('section', {class: 'project-specification', 'aria-label': '项目规格'},
    el('header', {}, el('h2', {text: '项目规格'}),
      acceptance?.total ? el('p', {class: 'pane-sub', text: `验收记录 ${acceptance.verifiedCount ?? 0} / ${acceptance.total} 条已验证`}) : null),
    hasContent ? markdown(content) : el('p', {class: 'pane-sub', text: '这个项目还没有整理好的规格。'}));
}
