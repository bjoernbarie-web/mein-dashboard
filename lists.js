for (const key of ['tasks', 'shopping']) {
  let items = [];
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) items = saved;
  } catch {
    // The lists still work in memory when local storage is unavailable.
  }

  const list = document.getElementById(key);
  const form = document.getElementById(key + 'Form');
  const input = form.querySelector('input');

  function render() {
    list.replaceChildren(...items.map((item, index) => {
      const row = document.createElement('li');
      const check = document.createElement('input');
      const label = document.createElement('span');
      const remove = document.createElement('button');
      row.classList.toggle('done', !!item.done);
      check.type = 'checkbox';
      check.checked = item.done;
      check.setAttribute('aria-label', item.text + ' als erledigt markieren');
      check.onchange = () => {
        item.done = check.checked;
        save();
      };
      label.textContent = item.text;
      remove.className = 'delete';
      remove.textContent = '×';
      remove.setAttribute('aria-label', item.text + ' löschen');
      remove.onclick = () => {
        items.splice(index, 1);
        save();
      };
      row.append(check, label, remove);
      return row;
    }));
  }

  function save() {
    try {
      localStorage.setItem(key, JSON.stringify(items));
    } catch {
      alert('Lokales Speichern nicht verfügbar.');
    }
    render();
  }

  form.onsubmit = event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    items.push({ text, done: false });
    input.value = '';
    save();
  };
  render();
}
