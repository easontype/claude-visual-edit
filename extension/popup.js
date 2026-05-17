(async () => {
  const dot = document.getElementById('dot');
  const msg = document.getElementById('msg');
  try {
    const r = await fetch('http://127.0.0.1:48820/health', { cache: 'no-store' });
    const d = await r.json();
    if (d.server === 'claude-visual-edit') {
      dot.classList.add('on');
      msg.textContent = 'Session active';
    } else {
      msg.textContent = 'No active session';
    }
  } catch {
    msg.textContent = 'No active session';
  }
})();
