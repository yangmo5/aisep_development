// Display resources only. Project titles and navigation preferences are never translated.
const labels = {
  projects: ['Projects', '项目'], new: ['New project', '新建项目'], search: ['Search projects', '搜索项目'],
  pinned: ['Pinned', '置顶'], all: ['Projects', '项目'], recent: ['Recent', '最近'], archived: ['Archived projects', '已归档项目'],
  more: ['Project actions', '项目操作'], pin: ['Pin project', '置顶项目'], unpin: ['Unpin project', '取消置顶'],
  rename: ['Rename project', '重命名项目'], archive: ['Archive project', '归档项目'], restore: ['Restore project', '恢复项目'],
  knowledge: ['Knowledge', '知识库'],
  empty: ['No projects', '暂无项目'], noResults: ['No matching projects', '没有匹配的项目'],
  local: ['Pin and archive preferences are saved in this browser only.', '置顶与归档偏好仅保存在此浏览器。'],
  preferencesRead: ['Your project list preferences could not be loaded. Try again to make changes.', '项目目录偏好无法读取，请重试后修改。'],
  preferencesInvalid: ['Your saved project list preferences could not be restored. The saved data has been kept.', '项目目录偏好异常，已保留原数据。'],
  preferencesUnsaved: ['Your project list changes could not be saved. They will last only for this session.', '目录偏好未保存，仅本次会话有效。'],
  retry: ['Retry', '重试'], title: ['Project name', '项目名称'], save: ['Save', '保存'], saving: ['Saving…', '保存中…'],
  cancel: ['Cancel', '取消'], titleRequired: ['Enter a project name.', '请输入项目名称。'],
  titleLimit: ['Project name (max. 32 characters)', '项目名称（最多 32 个字符）'],
  titleTooLong: ['Use 32 characters or fewer.', '请使用不超过 32 个字符的名称。'],
  renameFailed: ['Rename failed. Your input has been retained; try again.', '重命名失败，已保留输入，请重试。'],
};

export const sidebarText = (key, locale = 'en') => labels[key]?.[locale === 'zh-CN' ? 1 : 0] ?? key;
