const tokenInput = document.getElementById('token');
const saveBtn = document.getElementById('save');
const statusEl = document.getElementById('status');

chrome.storage.sync.get('figmaToken', (data) => {
  if (data.figmaToken) {
    tokenInput.value = data.figmaToken;
  }
});

saveBtn.addEventListener('click', () => {
  const token = tokenInput.value.trim();

  if (!token) {
    statusEl.textContent = 'Please enter a token.';
    statusEl.className = 'status error';
    return;
  }

  // Quick validation: test the token against Figma API
  fetch('https://api.figma.com/v1/me', {
    headers: { 'X-Figma-Token': token }
  })
    .then((res) => {
      if (!res.ok) throw new Error('Invalid token');
      return res.json();
    })
    .then((user) => {
      chrome.storage.sync.set({ figmaToken: token }, () => {
        statusEl.textContent = `Saved! Connected as ${user.handle || user.email}`;
        statusEl.className = 'status success';
      });
    })
    .catch(() => {
      statusEl.textContent = 'Invalid token. Please check and try again.';
      statusEl.className = 'status error';
    });
});
