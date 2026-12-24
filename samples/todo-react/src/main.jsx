import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import s from './app.module.css';

function useRoute() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const go = (to) => {
    history.pushState({}, '', to);
    setPath(to);
  };
  return [path, go];
}

function Todos() {
  const [todos, setTodos] = useState([]);
  const [text, setText] = useState('');
  const [filter, setFilter] = useState('all');
  const load = async () => setTodos(await (await fetch('/api/todos')).json());
  useEffect(() => {
    void load();
    if (window.__SAMPLE_EXTRA_API) void fetch('/api/stats');
  }, []);
  const add = async () => {
    if (!text.trim()) return;
    await fetch('/api/todos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: text.trim() }) });
    setText('');
    await load();
  };
  const toggle = async (t) => {
    setTodos((cur) => cur.map((x) => (x.id === t.id ? { ...x, done: !t.done } : x)));
    await fetch(`/api/todos/${t.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ done: !t.done }) });
    await load();
  };
  const remove = async (t) => {
    await fetch(`/api/todos/${t.id}`, { method: 'DELETE' });
    await load();
  };
  const shown = todos.filter((t) => (filter === 'all' ? true : filter === 'done' ? t.done : !t.done));
  return (
    <section>
      <div className={s.row}>
        <input className={s.input} placeholder="What needs doing?" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
      </div>
      <div className={s.row}>
        <label>
          Show{' '}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All</option>
            <option value="active">Active</option>
            <option value="done">Done</option>
          </select>
        </label>
        <span className={s.muted}>{todos.filter((t) => !t.done).length} left</span>
      </div>
      <ul className={s.list}>
        {shown.map((t) => (
          <li key={t.id} className={s.item}>
            <input type="checkbox" aria-label={`Done: ${t.title}`} checked={t.done} onChange={() => toggle(t)} />
            <span className={t.done ? s.done : undefined}>{t.title}</span>
            <button type="button" data-testid={`delete-${t.id}`} className={s.button} onClick={() => remove(t)}>
              Delete
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Settings() {
  const [theme, setTheme] = useState('light');
  const [saved, setSaved] = useState('');
  const save = async () => {
    const res = await fetch('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ theme }) });
    const data = await res.json();
    setSaved(`Saved at ${data.savedAt}`);
  };
  return (
    <section>
      <div className={s.row}>
        <label>
          Theme{' '}
          <select value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </div>
      <button type="button" className={s.button} onClick={save}>
        Save settings
      </button>
      <p className={s.muted}>{saved}</p>
    </section>
  );
}

function App() {
  const [path, go] = useRoute();
  return (
    <main className={s.page}>
      <h1>Todos</h1>
      <nav className={s.nav}>
        <a href="/" onClick={(e) => { e.preventDefault(); go('/'); }}>List</a>
        <a href="/settings" onClick={(e) => { e.preventDefault(); go('/settings'); }}>Settings</a>
      </nav>
      {path === '/settings' ? <Settings /> : <Todos />}
      <p className={s.muted}>Page opened at {new Date().toLocaleString('en-US')}</p>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
