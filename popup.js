// ─── DOM References ───
const fileInfoEl = document.getElementById('fileInfo');
const notFigmaState = document.getElementById('notFigmaState');
const noTokenState = document.getElementById('noTokenState');
const loadingState = document.getElementById('loadingState');
const errorState = document.getElementById('errorState');
const emptyState = document.getElementById('emptyState');
const errorMessage = document.getElementById('errorMessage');
const mainContent = document.getElementById('mainContent');
const pageSelect = document.getElementById('pageSelect');
const frameList = document.getElementById('frameList');
const selectAllCheckbox = document.getElementById('selectAll');
const selectionCount = document.getElementById('selectionCount');
const formatSelect = document.getElementById('formatSelect');
const copyBtn = document.getElementById('copyBtn');
const searchInput = document.getElementById('searchInput');
const searchClear = document.getElementById('searchClear');
const toast = document.getElementById('toast');

// ─── State ───
let fileKey = null;
let fileName = null;
let figmaToken = null;
let fileData = null;
let selectedIds = new Set();
let allFrames = []; // flat list of { id, name, type, path } for copy logic
let allEntries = []; // full entry list (sections + frames) for filtering
let rawEntries = []; // entries before dedup (to resolve deduped nodes)
let activeNodeId = null; // node-id from URL to auto-focus

// ─── Init ───
document.addEventListener('DOMContentLoaded', init);

async function init() {
  // Load saved format preference
  chrome.storage.sync.get(['figmaToken', 'copyFormat'], async (data) => {
    figmaToken = data.figmaToken;
    if (data.copyFormat) {
      formatSelect.value = data.copyFormat;
    }

    // Get current tab URL
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const parsed = parseFigmaUrl(tab?.url || '');

    if (!parsed) {
      showState('notFigma');
      return;
    }

    fileKey = parsed.fileKey;
    fileName = parsed.fileName;
    activeNodeId = parsed.nodeId;

    if (!figmaToken) {
      showState('noToken');
      return;
    }

    loadFile();
  });
}

// ─── URL Parsing ───
function parseFigmaUrl(url) {
  // Matches: figma.com/design/{fileKey}/{fileName}?...
  // Also: figma.com/file/{fileKey}/{fileName}?...
  const match = url.match(/figma\.com\/(?:design|file|proto)\/([a-zA-Z0-9]+)(?:\/([^?/]*))?/);
  if (!match) return null;

  // Extract node-id from query params (format: node-id=1234-5678)
  const nodeIdMatch = url.match(/node-id=([^&]+)/);
  const nodeId = nodeIdMatch ? nodeIdMatch[1].replace('-', ':') : null;

  return {
    fileKey: match[1],
    fileName: match[2] ? decodeURIComponent(match[2].replace(/-/g, ' ')) : 'Untitled',
    nodeId
  };
}

// ─── API Calls ───
async function loadFile() {
  showState('loading');

  try {
    // depth=3: fast load for pages + sections + frames
    const res = await fetch(
      `https://api.figma.com/v1/files/${fileKey}?depth=3`,
      { headers: { 'X-Figma-Token': figmaToken } }
    );

    if (res.status === 403) {
      throw new Error('Access denied. Check your token permissions or file access.');
    }
    if (res.status === 404) {
      throw new Error('File not found. The file may have been deleted or moved.');
    }
    if (!res.ok) {
      throw new Error(`Figma API error (${res.status})`);
    }

    fileData = await res.json();
    fileName = fileData.name || fileName;
    fileInfoEl.textContent = fileName;

    await populatePages();
    showState('main');
  } catch (err) {
    errorMessage.textContent = err.message;
    showState('error');
  }
}

// ─── Pages ───
async function populatePages() {
  pageSelect.innerHTML = '';

  const pages = fileData.document.children || [];
  pages.forEach((page, index) => {
    const opt = document.createElement('option');
    opt.value = index;
    opt.textContent = page.name;
    pageSelect.appendChild(opt);
  });

  // Auto-select the page containing the active node
  let targetPageIndex = 0;
  if (activeNodeId) {
    let found = findNodePage(activeNodeId);

    // If not found in depth=3 data, resolve via targeted API call
    if (found === -1) {
      found = await resolveNodePage(activeNodeId);
    }

    if (found !== -1) {
      targetPageIndex = found;
      pageSelect.value = targetPageIndex;
    }
  }

  renderFrames(targetPageIndex);
}

// ─── Resolve node page via single batch API call ───
async function resolveNodePage(nodeId) {
  try {
    const pages = fileData.document.children || [];
    if (pages.length === 0) return -1;

    // Single call: fetch all pages at depth=4 + the target node
    const pageIds = pages.map((p) => p.id).join(',');
    const res = await fetch(
      `https://api.figma.com/v1/files/${fileKey}/nodes?ids=${pageIds}&depth=4`,
      { headers: { 'X-Figma-Token': figmaToken } }
    );
    if (!res.ok) return -1;

    const data = await res.json();

    // Check which page contains the target node
    for (let i = 0; i < pages.length; i++) {
      const pageNode = data.nodes?.[pages[i].id]?.document;
      if (pageNode && nodeExistsIn(pageNode, nodeId)) return i;
    }
  } catch {
    // Silently fail -- page detection is best-effort
  }
  return -1;
}

function findFrameByName(node, name) {
  if (FRAME_TYPES.includes(node.type) && node.name === name) return true;
  if (!node.children) return false;
  return node.children.some((child) => findFrameByName(child, name));
}

// ─── Find which page contains a given node-id (recursive) ───
function findNodePage(nodeId) {
  const pages = fileData.document.children || [];
  for (let i = 0; i < pages.length; i++) {
    if (nodeExistsIn(pages[i], nodeId)) return i;
  }
  return -1;
}

function nodeExistsIn(node, nodeId) {
  if (node.id === nodeId) return true;
  if (!node.children) return false;
  return node.children.some((child) => nodeExistsIn(child, nodeId));
}

function findNodeName(nodeId) {
  // Search raw entries first (fastest)
  const entry = rawEntries.find((e) => e.id === nodeId);
  if (entry) return entry.name;

  // Search full file data recursively
  const pages = fileData.document.children || [];
  for (const page of pages) {
    const name = findNameIn(page, nodeId);
    if (name) return name;
  }
  return null;
}

function findNameIn(node, nodeId) {
  if (node.id === nodeId) return node.name;
  if (!node.children) return null;
  for (const child of node.children) {
    const name = findNameIn(child, nodeId);
    if (name) return name;
  }
  return null;
}

// ─── Frame collection (recursive) ───
const FRAME_TYPES = ['FRAME', 'COMPONENT', 'COMPONENT_SET'];
const CONTAINER_TYPES = ['SECTION'];
// Types that we traverse through without showing as headers
const PASSTHROUGH_TYPES = ['GROUP', 'INSTANCE', 'BOOLEAN_OPERATION'];

function collectFrames(node, parentPath) {
  const results = [];
  const children = node.children || [];

  children.forEach((child) => {
    if (CONTAINER_TYPES.includes(child.type)) {
      // Section: add as a group header, then recurse into its children
      results.push({ kind: 'section', name: child.name, id: child.id, path: parentPath });
      const nested = collectFrames(child, parentPath ? `${parentPath} / ${child.name}` : child.name);
      results.push(...nested);
    } else if (FRAME_TYPES.includes(child.type)) {
      results.push({
        kind: 'frame',
        id: child.id,
        name: child.name,
        type: child.type,
        path: parentPath
      });
    } else if (PASSTHROUGH_TYPES.includes(child.type) && child.children) {
      // Traverse through groups/instances without adding a header
      const nested = collectFrames(child, parentPath);
      results.push(...nested);
    }
  });

  return results;
}

// ─── Deduplication (same name + same path = show only first) ───
function deduplicateEntries(entries) {
  const seen = new Set();
  const result = [];

  entries.forEach((entry) => {
    if (entry.kind === 'section') {
      result.push(entry);
      return;
    }

    const key = `${entry.path || ''}::${entry.name}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(entry);
    }
  });

  // Remove section headers that have no frames after dedup
  const cleaned = [];
  for (let i = 0; i < result.length; i++) {
    if (result[i].kind === 'section') {
      const hasFrameAfter = result.slice(i + 1).some((e) => {
        if (e.kind === 'section') return false; // hit next section
        return e.kind === 'frame';
      });
      if (hasFrameAfter) cleaned.push(result[i]);
    } else {
      cleaned.push(result[i]);
    }
  }

  return cleaned;
}

// ─── Frames ───
function renderFrames(pageIndex) {
  selectedIds.clear();
  allFrames = [];
  allEntries = [];
  rawEntries = [];
  searchInput.value = '';
  searchClear.style.display = 'none';

  const page = fileData.document.children[pageIndex];
  if (!page || !page.children || page.children.length === 0) {
    showState('empty');
    return;
  }

  rawEntries = collectFrames(page, '');
  const entries = deduplicateEntries(rawEntries);

  const frameEntries = entries.filter((e) => e.kind === 'frame');
  if (frameEntries.length === 0) {
    showState('empty');
    return;
  }

  allFrames = frameEntries;
  allEntries = entries;

  renderEntries(entries);

  mainContent.style.display = 'flex';
  mainContent.style.flexDirection = 'column';
  mainContent.style.flex = '1';

  // Auto-fill search and scroll to the active node from URL
  if (activeNodeId) {
    const activeName = findNodeName(activeNodeId);
    if (activeName) {
      searchInput.value = activeName;
      searchClear.style.display = 'flex';
      filterEntries(activeName.toLowerCase());
    }
    scrollToNode(activeNodeId);
  }
}

function scrollToNode(nodeId) {
  // Strategy 1: Exact match in the rendered list
  let target = frameList.querySelector(`.frame-item[data-node-id="${nodeId}"]`);

  // Strategy 2: Node was deduped -- find its name from raw entries, then find the surviving entry
  if (!target) {
    const rawMatch = rawEntries.find((e) => e.kind === 'frame' && e.id === nodeId);
    if (rawMatch) {
      // Find the rendered entry with same name + path (the one that survived dedup)
      const surviving = allFrames.find(
        (f) => f.name === rawMatch.name && f.path === rawMatch.path
      );
      if (surviving) {
        target = frameList.querySelector(`.frame-item[data-node-id="${surviving.id}"]`);
      }
    }
  }

  // Strategy 3: Node is a child element inside a frame -- find the parent section
  if (!target) {
    const pageIndex = parseInt(pageSelect.value);
    const page = fileData.document.children[pageIndex];
    if (page) {
      const parentInfo = findParentFrameOrSection(page, nodeId);
      if (parentInfo) {
        if (parentInfo.type === 'frame') {
          target = frameList.querySelector(`.frame-item[data-node-id="${parentInfo.id}"]`);
        } else if (parentInfo.type === 'section') {
          target = frameList.querySelector(`.section-header[data-section-id="${parentInfo.id}"]`);
        }
      }
    }
  }

  if (target) {
    target.classList.add('focus-highlight');
    setTimeout(() => {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
    setTimeout(() => {
      target.classList.remove('focus-highlight');
    }, 2500);
  }
}

function findParentFrameOrSection(page, targetId) {
  // Walk the page tree to find which frame or section contains this node
  const children = page.children || [];
  for (const child of children) {
    if (child.id === targetId) {
      return { type: child.type === 'SECTION' ? 'section' : 'frame', id: child.id };
    }
    if (child.type === 'SECTION') {
      const sectionChildren = child.children || [];
      for (const frame of sectionChildren) {
        if (frame.id === targetId) {
          return { type: 'frame', id: frame.id };
        }
        // Check if targetId is a child of this frame (nested deeper than depth=3)
        if (frame.children && frame.children.some((c) => c.id === targetId)) {
          return { type: 'frame', id: frame.id };
        }
      }
      // Check if targetId is somewhere in this section
      if (nodeExistsIn(child, targetId)) {
        return { type: 'section', id: child.id };
      }
    } else if (FRAME_TYPES.includes(child.type)) {
      if (nodeExistsIn(child, targetId)) {
        return { type: 'frame', id: child.id };
      }
    }
  }
  return null;
}

function renderEntries(entries) {
  frameList.innerHTML = '';

  const visibleFrames = entries.filter((e) => e.kind === 'frame');
  if (visibleFrames.length === 0) {
    const noResults = document.createElement('div');
    noResults.className = 'no-results';
    noResults.textContent = 'No frames match your search.';
    frameList.appendChild(noResults);
    updateSelectionUI();
    return;
  }

  // Build a map of section id -> child frame ids for group selection
  const sectionChildMap = buildSectionChildMap(entries);

  entries.forEach((entry) => {
    if (entry.kind === 'section') {
      const childIds = sectionChildMap[entry.id] || [];
      const header = document.createElement('div');
      header.className = 'section-header';
      header.dataset.sectionId = entry.id;
      header.innerHTML = `
        <label class="checkbox-label section-checkbox" onclick="event.stopPropagation()">
          <input type="checkbox" data-section-id="${entry.id}" />
          <span class="checkmark"></span>
        </label>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <rect x="1" y="1" width="10" height="10" rx="2" stroke="currentColor" stroke-width="1.2" fill="none" stroke-dasharray="2 1.5"/>
        </svg>
        <span>${escapeHtml(entry.name)}</span>
      `;

      const sectionCb = header.querySelector('input[type="checkbox"]');

      // Update section checkbox state based on current selections
      updateSectionCheckbox(sectionCb, childIds);

      sectionCb.addEventListener('change', (e) => {
        toggleSectionFrames(childIds, e.target.checked);
        updateSelectionUI();
      });

      header.addEventListener('click', () => {
        sectionCb.checked = !sectionCb.checked;
        toggleSectionFrames(childIds, sectionCb.checked);
        updateSelectionUI();
      });

      frameList.appendChild(header);
      return;
    }

    const item = document.createElement('div');
    item.className = 'frame-item' + (entry.path ? ' nested' : '');
    if (selectedIds.has(entry.id)) item.classList.add('selected');
    item.dataset.nodeId = entry.id;

    const typeLabel = getTypeLabel(entry.type);

    item.innerHTML = `
      <label class="checkbox-label" onclick="event.stopPropagation()">
        <input type="checkbox" data-node-id="${entry.id}" ${selectedIds.has(entry.id) ? 'checked' : ''} />
        <span class="checkmark"></span>
      </label>
      <div class="frame-info">
        <div class="frame-name" title="${escapeHtml(entry.name)}">${escapeHtml(entry.name)}</div>
        <div class="frame-meta">${entry.path ? `<span class="frame-path">${escapeHtml(entry.path)}</span> · ` : ''}${entry.id}</div>
      </div>
      <span class="frame-type-badge">${typeLabel}</span>
      <button class="icon-btn view-btn" data-view-id="${entry.id}" title="View in Figma" onclick="event.stopPropagation()">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
          <path d="M8 3C4 3 1.5 8 1.5 8s2.5 5 6.5 5 6.5-5 6.5-5-2.5-5-6.5-5Z" stroke="currentColor" stroke-width="1.3" fill="none"/>
          <circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.3" fill="none"/>
        </svg>
      </button>
    `;

    const checkbox = item.querySelector('input[type="checkbox"]');

    item.addEventListener('click', () => {
      checkbox.checked = !checkbox.checked;
      toggleFrame(entry.id, checkbox.checked, item);
    });

    checkbox.addEventListener('change', (e) => {
      toggleFrame(entry.id, e.target.checked, item);
    });

    const viewBtn = item.querySelector('.view-btn');
    viewBtn.addEventListener('click', () => {
      const nodeIdUrl = entry.id.replace(':', '-');
      const encodedName = encodeURIComponent(fileName).replace(/%20/g, '-');
      const url = `https://www.figma.com/design/${fileKey}/${encodedName}?node-id=${nodeIdUrl}`;
      chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
        chrome.tabs.update(tab.id, { url });
      });
    });

    frameList.appendChild(item);
  });

  updateSelectionUI();
}

function toggleFrame(nodeId, checked, itemEl) {
  if (checked) {
    selectedIds.add(nodeId);
    itemEl.classList.add('selected');
  } else {
    selectedIds.delete(nodeId);
    itemEl.classList.remove('selected');
  }
  updateSelectionUI();
  updateAllSectionCheckboxes();
}

// ─── Section group helpers ───
function buildSectionChildMap(entries) {
  const map = {};
  let currentSectionId = null;

  entries.forEach((entry) => {
    if (entry.kind === 'section') {
      currentSectionId = entry.id;
      map[currentSectionId] = [];
    } else if (entry.kind === 'frame' && currentSectionId) {
      map[currentSectionId].push(entry.id);
    } else if (entry.kind === 'frame') {
      currentSectionId = null;
    }
  });

  return map;
}

function toggleSectionFrames(childIds, checked) {
  childIds.forEach((id) => {
    const item = frameList.querySelector(`.frame-item[data-node-id="${id}"]`);
    if (!item) return;
    const cb = item.querySelector('input[type="checkbox"]');
    cb.checked = checked;
    if (checked) {
      selectedIds.add(id);
      item.classList.add('selected');
    } else {
      selectedIds.delete(id);
      item.classList.remove('selected');
    }
  });
}

function updateSectionCheckbox(sectionCb, childIds) {
  if (childIds.length === 0) return;
  const selectedCount = childIds.filter((id) => selectedIds.has(id)).length;
  sectionCb.checked = selectedCount === childIds.length;
  sectionCb.indeterminate = selectedCount > 0 && selectedCount < childIds.length;
}

function updateAllSectionCheckboxes() {
  const sectionCbs = frameList.querySelectorAll('input[data-section-id]');
  sectionCbs.forEach((cb) => {
    const sectionId = cb.dataset.sectionId;
    const sectionHeader = frameList.querySelector(`.section-header[data-section-id="${sectionId}"]`);
    if (!sectionHeader) return;

    // Collect child frame ids by walking next siblings until next section header
    const childIds = [];
    let sibling = sectionHeader.nextElementSibling;
    while (sibling && !sibling.classList.contains('section-header')) {
      if (sibling.classList.contains('frame-item') && sibling.dataset.nodeId) {
        childIds.push(sibling.dataset.nodeId);
      }
      sibling = sibling.nextElementSibling;
    }

    updateSectionCheckbox(cb, childIds);
  });
}

function updateSelectionUI() {
  const visibleItems = frameList.querySelectorAll('.frame-item');
  const visibleTotal = visibleItems.length;
  const visibleChecked = frameList.querySelectorAll('.frame-item.selected').length;

  selectionCount.textContent = `${selectedIds.size} selected`;
  selectAllCheckbox.checked = visibleTotal > 0 && visibleChecked === visibleTotal;
  selectAllCheckbox.indeterminate = visibleChecked > 0 && visibleChecked < visibleTotal;
  copyBtn.disabled = selectedIds.size === 0;
}

// ─── Select All (applies to visible/filtered items) ───
selectAllCheckbox.addEventListener('change', (e) => {
  const items = frameList.querySelectorAll('.frame-item');
  items.forEach((item) => {
    const cb = item.querySelector('input[type="checkbox"]');
    cb.checked = e.target.checked;
    if (e.target.checked) {
      selectedIds.add(item.dataset.nodeId);
      item.classList.add('selected');
    } else {
      selectedIds.delete(item.dataset.nodeId);
      item.classList.remove('selected');
    }
  });
  updateSelectionUI();
});

// ─── Search ───
searchInput.addEventListener('input', () => {
  const query = searchInput.value.trim().toLowerCase();
  searchClear.style.display = query ? 'flex' : 'none';

  if (!query) {
    renderEntries(allEntries);
    return;
  }

  filterEntries(query);
});

searchClear.addEventListener('click', () => {
  searchInput.value = '';
  searchClear.style.display = 'none';
  renderEntries(allEntries);
  searchInput.focus();
});

function filterEntries(query) {
  const filtered = [];
  let currentSection = null;
  let sectionHasMatch = false;

  allEntries.forEach((entry) => {
    if (entry.kind === 'section') {
      // Flush previous section if it had matches
      if (currentSection && sectionHasMatch) {
        filtered.push(currentSection.header, ...currentSection.frames);
      }
      currentSection = { header: entry, frames: [] };
      sectionHasMatch = false;
    } else if (entry.kind === 'frame') {
      const nameMatch = entry.name.toLowerCase().includes(query);
      const pathMatch = entry.path && entry.path.toLowerCase().includes(query);
      const idMatch = entry.id.includes(query);

      if (nameMatch || pathMatch || idMatch) {
        if (currentSection) {
          currentSection.frames.push(entry);
          sectionHasMatch = true;
        } else {
          filtered.push(entry);
        }
      }
    }
  });

  // Flush last section
  if (currentSection && sectionHasMatch) {
    filtered.push(currentSection.header, ...currentSection.frames);
  }

  renderEntries(filtered);
}

// ─── Page Change ───
pageSelect.addEventListener('change', (e) => {
  renderFrames(parseInt(e.target.value));
});

// ─── Format Change ───
formatSelect.addEventListener('change', () => {
  chrome.storage.sync.set({ copyFormat: formatSelect.value });
});

// ─── Copy ───
copyBtn.addEventListener('click', async () => {
  const format = formatSelect.value;
  const links = [];
  const encodedFileName = encodeURIComponent(fileName).replace(/%20/g, '-');

  // Use allFrames (flat list) to preserve order and include nested frames
  allFrames
    .filter((frame) => selectedIds.has(frame.id))
    .forEach((frame) => {
      const nodeIdUrl = frame.id.replace(':', '-');
      const url = `https://www.figma.com/design/${fileKey}/${encodedFileName}?node-id=${nodeIdUrl}`;
      const displayName = frame.path ? `${frame.path} / ${frame.name}` : frame.name;

      switch (format) {
        case 'named':
          links.push(`${displayName}: ${url}`);
          break;
        case 'markdown':
          links.push(`- [${displayName}](${url})`);
          break;
        default:
          links.push(url);
      }
    });

  const text = links.join('\n');

  try {
    await navigator.clipboard.writeText(text);
    showToast(`${links.length} link${links.length > 1 ? 's' : ''} copied!`);
  } catch {
    showToast('Failed to copy. Try again.', true);
  }
});

// ─── Navigation ───
document.getElementById('settingsBtn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

document.getElementById('goSettingsBtn')?.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

document.getElementById('retryBtn')?.addEventListener('click', () => {
  loadFile();
});

// ─── Helpers ───
function showState(state) {
  notFigmaState.style.display = 'none';
  noTokenState.style.display = 'none';
  loadingState.style.display = 'none';
  errorState.style.display = 'none';
  emptyState.style.display = 'none';
  mainContent.style.display = 'none';

  switch (state) {
    case 'notFigma':
      notFigmaState.style.display = 'flex';
      break;
    case 'noToken':
      noTokenState.style.display = 'flex';
      break;
    case 'loading':
      loadingState.style.display = 'flex';
      break;
    case 'error':
      errorState.style.display = 'flex';
      break;
    case 'empty':
      emptyState.style.display = 'flex';
      break;
    case 'main':
      mainContent.style.display = 'flex';
      mainContent.style.flexDirection = 'column';
      mainContent.style.flex = '1';
      break;
  }
}

function showToast(message, isError = false) {
  toast.textContent = message;
  toast.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => {
    toast.className = 'toast';
  }, 2000);
}

function getTypeLabel(type) {
  const labels = {
    FRAME: 'Frame',
    COMPONENT: 'Component',
    COMPONENT_SET: 'Variants',
    SECTION: 'Section'
  };
  return labels[type] || type;
}

function escapeHtml(str) {
  const el = document.createElement('span');
  el.textContent = str;
  return el.innerHTML;
}
