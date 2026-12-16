// Which news entries were read, kept in this browser (localStorage) until the
// app has user accounts (phase 8). Shared by the news page, the menu badge
// and the dashboard banner, so all three always agree.

const KEY = 'saga-news-read';

export function readIds() {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]')); } catch { return new Set(); }
}

export function markRead(ids) {
  const read = readIds();
  for (const id of ids) read.add(id);
  localStorage.setItem(KEY, JSON.stringify([...read]));
}

export const unreadOf = (news) => {
  const read = readIds();
  return news.filter((n) => !read.has(n.id));
};
