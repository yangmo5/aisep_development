import {sidebarText} from './project-sidebar-labels.js?v=20261128plain1';
import {PROJECT_TITLE_MAX_LENGTH, compactProjectTitle, displayProjectTitle, projectTitleTooLong} from '../shared/project-title.js';

const PREFERENCE_KEY = 'aisep.studio.project-navigation.v1';
const PREFERENCE_SCHEMA = 'aisep-project-navigation/1';
let instance = 0;
const emptyPreferences = () => ({schema: PREFERENCE_SCHEMA, source: 'browser-local', pinned: [], archived: []});
function validIds(value) {
  return Array.isArray(value) && value.length <= 10000 && value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 256)
    && new Set(value).size === value.length;
}
function parsePreferences(raw) {
  if (raw === null) return emptyPreferences();
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'archived,pinned,schema,source'
    || value.schema !== PREFERENCE_SCHEMA || value.source !== 'browser-local'
    || !validIds(value.pinned) || !validIds(value.archived)) throw new Error('INVALID_NAVIGATION_PREFERENCES');
  return value;
}

/** Only navigation IDs are stored locally. The existing project service owns project data. */
export function mountProjectSidebar({root, api, getProjects, getProject, onSelect, onNew, onChanged, onArchiveCurrent, onKnowledge,
  locale = 'en', storage,displayTitle=project=>project.title||project.id} = {}) {
  const text = key => sidebarText(key, locale);
  const document = root.ownerDocument || globalThis.document;
  const prefix = `studio-project-sidebar-${++instance}`;
  const refs = {}, rowActions = new Map();
  let preferences = emptyPreferences(), preferenceError = '', preferenceReadable = false, unsaved = false;
  let query = '', showArchived = false, destroyed = false, activeProject = getProject(), dialogContext = null;

  function node(tag, className, content) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content !== undefined) element.textContent = content;
    return element;
  }
  function action(name, label, handler, projectId) {
    const button = node('button', 'project-sidebar-button', label);
    button.type = 'button'; button.dataset.action = name;
    if (projectId !== undefined) button.dataset.projectId = projectId;
    button.addEventListener('click', handler);
    return button;
  }
  function projects() {
    const seen = new Set();
    const catalog = getProjects();
    return (Array.isArray(catalog) ? catalog : []).filter(project => {
      if (!project || typeof project.id !== 'string' || !project.id || seen.has(project.id)) return false;
      seen.add(project.id); return true;
    }).sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')));
  }
  function readPreferences() {
    try {
      if (storage === undefined) storage = globalThis.localStorage;
      if (!storage || typeof storage.getItem !== 'function') throw new Error('STORAGE_UNAVAILABLE');
      const raw = storage.getItem(PREFERENCE_KEY);
      try { preferences = parsePreferences(raw); }
      catch { preferenceError = 'preferencesInvalid'; preferenceReadable = false; return; }
      preferenceReadable = true; preferenceError = ''; unsaved = false;
    } catch { preferenceError = 'preferencesRead'; preferenceReadable = false; }
  }
  function savePreferences() {
    if (!preferenceReadable) return;
    try { storage.setItem(PREFERENCE_KEY, JSON.stringify(preferences)); preferenceError = ''; unsaved = false; }
    catch { preferenceError = 'preferencesUnsaved'; unsaved = true; }
  }
  function focusAction(id, name = 'select') {
    const target = rowActions.get(`${id}:${name}`) || rowActions.get(`${getProject()}:select`) || refs.search;
    const menu = target._projectMenu;
    if (menu) menu.open = true;
    target.focus();
  }
  function changePreference(kind, id) {
    if (!preferenceReadable || !projects().some(project => project.id === id)) return;
    const has = preferences[kind].includes(id);
    preferences = {...preferences, [kind]: has ? preferences[kind].filter(value => value !== id) : [...preferences[kind], id]};
    savePreferences();
    if (kind === 'archived' && !has && id === getProject()) onArchiveCurrent?.();
    render();
    focusAction(id, kind === 'pinned' ? 'pin' : 'select');
  }
  function closeRename({restore = true} = {}) {
    if (!dialogContext) return;
    const previous = dialogContext; dialogContext = null;
    refs.dialog.close();
    if (restore) focusAction(previous.id, 'rename');
  }
  function openRename(project, trigger) {
    closeRename({restore: false});
    dialogContext = {id: project.id, projectAtOpen: getProject(), trigger, busy: false};
    refs.renameTitle.value = String(project.title || project.id);
    refs.renameError.textContent = ''; refs.renameTitle.removeAttribute('aria-invalid');
    refs.renameSave.disabled = false; refs.renameTitle.disabled = false; refs.renameSave.textContent = text('save');
    refs.dialog.showModal(); refs.renameTitle.focus(); refs.renameTitle.select();
  }
  async function rename(event) {
    event.preventDefault();
    const context = dialogContext;
    if (!context || context.busy) return;
    const title = compactProjectTitle(refs.renameTitle.value);
    if (!title) {
      refs.renameError.textContent = text('titleRequired'); refs.renameTitle.setAttribute('aria-invalid', 'true'); refs.renameTitle.focus(); return;
    }
    if (projectTitleTooLong(title)) {
      refs.renameError.textContent = text('titleTooLong'); refs.renameTitle.setAttribute('aria-invalid', 'true'); refs.renameTitle.focus(); return;
    }
    context.busy = true; refs.renameSave.disabled = true; refs.renameTitle.disabled = true;
    refs.renameSave.textContent = text('saving'); refs.renameError.textContent = ''; refs.renameTitle.removeAttribute('aria-invalid');
    const current = () => !destroyed && dialogContext === context && getProject() === context.projectAtOpen
      && projects().some(project => project.id === context.id);
    try {
      const result = await api(`/api/projects/${encodeURIComponent(context.id)}/title`, {method: 'PUT', body: {title}});
      if (!current()) return;
      if (!result?.ok || result.project?.id !== context.id || typeof result.project.title !== 'string' || !result.project.title.trim()) throw new Error('INVALID_PROJECT_RESPONSE');
      onChanged?.(result.project);
      if (!current()) return;
      render(); closeRename();
    } catch {
      if (current()) refs.renameError.textContent = text('renameFailed');
    } finally {
      if (current()) {
        context.busy = false; refs.renameSave.disabled = false; refs.renameTitle.disabled = false; refs.renameSave.textContent = text('save');
        if (refs.renameError.textContent) refs.renameTitle.focus();
      }
    }
  }
  function row(project, archived) {
    const item = node('div', 'project-sidebar-row'); item.dataset.projectId = project.id;
    const title = String(displayTitle(project));
    const selected = project.id === getProject();
    if (selected) item.dataset.current = 'true';
    const select = action('select', displayProjectTitle(title), () => onSelect?.(project.id), project.id);
    select.className = 'project-sidebar-select'; select.title = title;
    select.setAttribute('aria-label', title);
    if (selected) select.setAttribute('aria-current', 'page');
    rowActions.set(`${project.id}:select`, select);
    if (archived) {
      select.disabled = true; select.removeAttribute('aria-current');
      const restore = action('restore', text('restore'), () => changePreference('archived', project.id), project.id);
      restore.disabled = !preferenceReadable; item.append(select, restore); return item;
    }
    const menu = node('details', 'project-sidebar-menu');
    const summary = node('summary', 'project-sidebar-menu-toggle', '⋯');
    summary.setAttribute('aria-label', `${text('more')}: ${title}`); summary.title = text('more');
    const popover = node('div', 'project-sidebar-menu-items');
    const pin = action('pin', text(preferences.pinned.includes(project.id) ? 'unpin' : 'pin'), () => changePreference('pinned', project.id), project.id);
    const renameButton = action('rename', text('rename'), () => { menu.open = false; openRename(project, renameButton); }, project.id);
    const archive = action('archive', text('archive'), () => changePreference('archived', project.id), project.id);
    pin.disabled = !preferenceReadable; archive.disabled = !preferenceReadable;
    for (const button of [pin, renameButton, archive]) { button._projectMenu = menu; rowActions.set(`${project.id}:${button.dataset.action}`, button); }
    menu.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); menu.open = false; summary.focus(); } });
    popover.append(pin, renameButton, archive); menu.append(summary, popover); item.append(select, menu); return item;
  }
  function group(label, entries, archived = false) {
    if (!entries.length) return;
    const section = node('section', 'project-sidebar-group');
    const heading = node('h2', 'project-sidebar-group-title', text(label)); section.append(heading);
    section.setAttribute('aria-label', text(label));
    for (const project of entries) section.append(row(project, archived));
    refs.list.append(section);
  }
  function render() {
    if (destroyed) return;
    const nextProject = getProject();
    if (nextProject !== activeProject) { activeProject = nextProject; closeRename({restore: false}); }
    if (dialogContext && !projects().some(project => project.id === dialogContext.id)) closeRename({restore: false});
    refs.list.replaceChildren(); rowActions.clear();
    const normalized = query.trim().toLocaleLowerCase();
    const catalog = projects(), matching = catalog.filter(project => `${displayTitle(project)}\n${project.title || ''}\n${project.id}`.toLocaleLowerCase().includes(normalized));
    const visible = matching.filter(project => !preferences.archived.includes(project.id));
    group('pinned', visible.filter(project => preferences.pinned.includes(project.id)));
    group('all', visible.filter(project => !preferences.pinned.includes(project.id)));
    if (!visible.length) refs.list.append(node('p', 'project-sidebar-empty', text(normalized ? 'noResults' : 'empty')));
    const archiveCount = catalog.filter(project => preferences.archived.includes(project.id)).length;
    refs.archivedToggle.textContent = `${text('archived')} (${archiveCount})`;
    refs.archivedToggle.hidden = archiveCount === 0 && !showArchived;
    refs.archivedToggle.setAttribute('aria-expanded', String(showArchived));
    if (showArchived) group('archived', matching.filter(project => preferences.archived.includes(project.id)), true);
    refs.preferenceStatus.replaceChildren(); refs.preferenceStatus.hidden = !preferenceError;
    if (preferenceError) {
      refs.preferenceStatus.append(node('span', '', text(preferenceError)), action('retry-preferences', text('retry'), () => {
        if (unsaved) savePreferences(); else readPreferences(); render();
      }));
    }
  }

  root.dataset.preferenceSource = 'browser-local';
  const nav = node('nav', 'project-sidebar-navigation'); nav.setAttribute('aria-label', text('projects'));
  const toolbar = node('div', 'project-sidebar-toolbar');
  const newProject = action('new', text('new'), () => onNew?.()); newProject.className += ' project-sidebar-new';
  refs.search = node('input', 'project-sidebar-search'); refs.search.type = 'search'; refs.search.dataset.action = 'search';
  refs.search.placeholder = text('search'); refs.search.setAttribute('aria-label', text('search')); refs.search.autocomplete = 'off';
  refs.search.addEventListener('input', () => { query = refs.search.value; render(); });
  refs.list = node('div', 'project-sidebar-list'); refs.list.id = `${prefix}-list`;
  refs.archivedToggle = action('show-archived', text('archived'), () => { showArchived = !showArchived; render(); });
  refs.archivedToggle.setAttribute('aria-controls', refs.list.id);
  refs.preferenceStatus = node('div', 'project-sidebar-preference-status'); refs.preferenceStatus.setAttribute('role', 'status');
  const footer = node('footer', 'project-sidebar-footer');
  const knowledge = action('knowledge', text('knowledge'), () => { if (!destroyed) onKnowledge?.(knowledge); });
  knowledge.disabled = typeof onKnowledge !== 'function';
  knowledge.setAttribute('aria-haspopup', 'dialog');
  footer.append(knowledge, refs.archivedToggle, node('p', 'project-sidebar-local-note', text('local')), refs.preferenceStatus);
  toolbar.append(newProject, refs.search); nav.append(toolbar, refs.list, footer);

  refs.dialog = node('dialog', 'project-sidebar-dialog'); refs.dialog.setAttribute('aria-labelledby', `${prefix}-dialog-title`);
  const form = node('form', 'project-sidebar-rename-form'); form.addEventListener('submit', rename);
  const heading = node('h2', '', text('rename')); heading.id = `${prefix}-dialog-title`;
  const label = node('label', '', text('titleLimit')); label.setAttribute('for', `${prefix}-title`);
  refs.renameTitle = node('input', 'project-sidebar-title-input'); refs.renameTitle.type = 'text'; refs.renameTitle.maxLength = PROJECT_TITLE_MAX_LENGTH;
  refs.renameTitle.id = `${prefix}-title`; refs.renameTitle.dataset.action = 'rename-title'; refs.renameTitle.autocomplete = 'off';
  refs.renameError = node('p', 'project-sidebar-rename-error'); refs.renameError.id = `${prefix}-error`; refs.renameError.setAttribute('role', 'alert');
  refs.renameTitle.setAttribute('aria-describedby', refs.renameError.id);
  refs.renameSave = action('rename-save', text('save'), () => {}); refs.renameSave.type = 'submit';
  const cancel = action('rename-cancel', text('cancel'), () => closeRename());
  const actions = node('div', 'project-sidebar-dialog-actions'); actions.append(cancel, refs.renameSave);
  form.append(heading, label, refs.renameTitle, refs.renameError, actions); refs.dialog.append(form);
  refs.dialog.addEventListener('cancel', event => { event.preventDefault(); closeRename(); });
  root.replaceChildren(nav, refs.dialog); readPreferences(); render();
  return {render, destroy() { if (destroyed) return; closeRename({restore: false}); destroyed = true; root.replaceChildren(); rowActions.clear(); }};
}
