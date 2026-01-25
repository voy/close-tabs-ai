let DEBUG_MODE = true; // Set to true to see why tabs were matched

let API_KEY = "";
let allTabs = [];
let currentMatchedUrls = [];
let currentMatchReasons = {}; // Store reasons for each matched URL
let presets = [];
let recentSearches = [];

// API Key management
async function saveApiKey(key) {
  return new Promise((resolve, reject) => {
    if (!chrome?.storage?.local) {
      reject(new Error("Chrome storage API not available"));
      return;
    }
    chrome.storage.local.set({ geminiApiKey: key }, () => {
      if (chrome.runtime.lastError) {
        reject(chrome.runtime.lastError);
      } else {
        API_KEY = key;
        resolve();
      }
    });
  });
}

async function loadApiKey() {
  return new Promise((resolve, reject) => {
    if (!chrome?.storage?.local) {
      console.error("Chrome storage API not available");
      resolve(""); // Resolve with empty string instead of rejecting
      return;
    }
    chrome.storage.local.get(['geminiApiKey'], (result) => {
      if (chrome.runtime.lastError) {
        console.error("Error loading API key:", chrome.runtime.lastError);
        resolve("");
      } else {
        API_KEY = result.geminiApiKey || "";
        resolve(API_KEY);
      }
    });
  });
}

// Preset and recent searches management
async function loadPresets() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['presets'], (result) => {
      presets = result.presets || [];
      resolve(presets);
    });
  });
}

async function savePresets() {
  return new Promise((resolve) => {
    chrome.storage.local.set({ presets }, resolve);
  });
}

async function loadRecentSearches() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['recentSearches'], (result) => {
      recentSearches = result.recentSearches || [];
      resolve(recentSearches);
    });
  });
}

async function saveRecentSearches() {
  return new Promise((resolve) => {
    chrome.storage.local.set({ recentSearches }, resolve);
  });
}

async function addRecentSearch(query) {
  // Remove if already exists
  recentSearches = recentSearches.filter(s => s !== query);
  // Add to beginning
  recentSearches.unshift(query);
  // Keep only last 5
  recentSearches = recentSearches.slice(0, 5);
  await saveRecentSearches();
}

async function addPreset(query) {
  if (!presets.includes(query)) {
    presets.push(query);
    await savePresets();
  }
}

async function removePreset(query) {
  presets = presets.filter(p => p !== query);
  await savePresets();
}

async function getAllTabs() {
  return new Promise((resolve) => {
    chrome.tabs.query({}, (tabs) => {
      // Sort by lastAccessed (oldest first) to show neglected tabs at the top
      const sortedTabs = tabs.sort((a, b) => a.lastAccessed - b.lastAccessed);

      resolve(sortedTabs.map(tab => ({
        url: tab.url,
        title: tab.title,
        id: tab.id,
        favIconUrl: tab.favIconUrl,
        lastAccessed: tab.lastAccessed
      })));
    });
  });
}

function closeTab(tabId) {
  chrome.tabs.remove(tabId, async () => {
    // Refresh the tab list
    allTabs = await getAllTabs();

    // Re-display results
    if (currentMatchedUrls.length > 0) {
      displayResults(currentMatchedUrls, true);
    } else {
      displayResults([], false);
    }
  });
}

function updateCloseAllButton() {
  const checkboxes = document.querySelectorAll('#results input[type="checkbox"]');
  const closeAllBtn = document.getElementById("closeAllBtn");
  const selectedCount = Array.from(checkboxes).filter(cb => cb.checked).length;

  closeAllBtn.textContent = `Close ${selectedCount} Selected Tab${selectedCount !== 1 ? 's' : ''}`;
  closeAllBtn.disabled = selectedCount === 0;
}

function closeSelectedTabs() {
  const checkboxes = document.querySelectorAll('#results input[type="checkbox"]:checked');
  const tabIds = Array.from(checkboxes).map(cb => parseInt(cb.dataset.tabId));

  if (tabIds.length === 0) return;

  // Confirm if closing more than 5 tabs
  if (tabIds.length > 5) {
    if (!confirm(`Are you sure you want to close ${tabIds.length} tabs?`)) {
      return;
    }
  }

  chrome.tabs.remove(tabIds, async () => {
    // Refresh the tab list
    allTabs = await getAllTabs();

    // Clear search and show all tabs
    clearSearch();
  });
}

function clearSearch() {
  document.getElementById("userQuery").value = "";
  currentMatchedUrls = [];
  currentMatchReasons = {};
  displayResults([], false);
  // Restore filter button in tab order
  document.getElementById("submit").tabIndex = 0;
}

async function filterTabs(userQuery, tabs) {
  if (!API_KEY) {
    throw new Error("API key not configured");
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${API_KEY}`;

  const debugInstructions = DEBUG_MODE
    ? `- Return a JSON array of objects with "url" and "reason" fields
- The "reason" should be a brief (5-10 words) explanation of why this tab matched
- Example format: [{"url": "https://example.com", "reason": "News site matching user query"}, {"url": "https://another.com", "reason": "Contains news content"}]`
    : `- Return ONLY a valid JSON array of the matching URLs (just the URL strings)
- Example format: ["https://example.com", "https://another.com"]`;

  const prompt = `You are a browser extension that helps users close tabs using natural language.
The user will tell you which tabs they want to close, and you must identify those tabs from the list provided.

IMPORTANT INSTRUCTIONS:
${debugInstructions}
- Follow the user's instructions to the best of your ability
- If the user says "first", return only the FIRST matching tab in the list
- If the user says "last", return only the LAST matching tab in the list
- If the user says "all", return ALL matching tabs
- COMMA-SEPARATED QUERIES: Treat commas as OR operators
  - Example: "gmail, calendar" = return all tabs that match Gmail OR Google Calendar
  - Example: "news, twitter, reddit" = return all tabs that are news sites OR Twitter OR Reddit
- QUANTITY-BASED EXCEPTIONS: Support keeping a specific number of tabs
  - Example: "all google services, except 1 maps tab" = return all Google tabs EXCEPT one Google Maps tab (keep the first matching Maps tab)
  - Example: "all gmail tabs except 2" = return all Gmail tabs except 2 (keep the first 2 Gmail tabs)
  - Example: "twitter tabs but keep 3" = return all Twitter tabs except 3 (keep the first 3 Twitter tabs)
  - When a quantity is specified with "except" or "but keep", EXCLUDE the first N matching tabs from the exception category
- INVERSE MODE: If the user says "except", "keep", "everything but", "all but", or similar phrases (without quantities), return ALL tabs EXCEPT the ones mentioned
  - Example: "close everything except Gmail" = return all tabs that are NOT Gmail
  - Example: "keep only YouTube" = return all tabs that are NOT YouTube
  - Example: "all but Twitter" = return all tabs that are NOT Twitter
- Do not include markdown formatting, code blocks, or any other text

User's request: "${userQuery}"

Available tabs (in order):
${JSON.stringify(tabs, null, 2)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
  });

  const data = await response.json();
  let responseText = data.candidates[0].content.parts[0].text;

  // Clean up response - remove markdown code blocks if present
  responseText = responseText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

  console.log("Filtered response:", responseText);

  const parsed = JSON.parse(responseText);

  if (DEBUG_MODE && parsed.length > 0 && typeof parsed[0] === 'object') {
    // Extract URLs and reasons
    const urls = parsed.map(item => item.url);
    const reasons = {};
    parsed.forEach(item => {
      reasons[item.url] = item.reason;
    });
    currentMatchReasons = reasons;
    return urls;
  } else {
    currentMatchReasons = {};
    return parsed;
  }
}

function displayResults(matchedUrls, showOnlyMatched = false) {
  const resultsDiv = document.getElementById("results");
  const tabCountDiv = document.getElementById("tabCount");
  const actionsDiv = document.getElementById("actions");
  resultsDiv.innerHTML = "";

  const tabsToShow = showOnlyMatched
    ? allTabs.filter(tab => matchedUrls.includes(tab.url))
    : allTabs;

  const matchedCount = matchedUrls.length;

  if (showOnlyMatched && matchedCount > 0) {
    tabCountDiv.textContent = `${matchedCount} tab${matchedCount !== 1 ? 's' : ''} matched`;
    actionsDiv.style.display = 'flex';
  } else if (showOnlyMatched) {
    tabCountDiv.textContent = 'No tabs matched';
    actionsDiv.style.display = 'none';
  } else {
    tabCountDiv.textContent = `Showing all ${allTabs.length} tabs`;
    actionsDiv.style.display = 'none';
  }

  tabsToShow.forEach((tab, index) => {
    const tabItem = document.createElement("div");
    tabItem.className = 'tab-item';
    // Focus first item in filtered mode
    if (showOnlyMatched && index === 0) {
      tabItem.classList.add("focused");
    }

    // Only show checkbox when in filtered mode
    let checkbox = null;
    if (showOnlyMatched) {
      checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = true;
      checkbox.dataset.tabId = tab.id;
    }

    const tabContent = document.createElement("div");
    tabContent.className = "tab-content";

    const favicon = document.createElement("img");
    favicon.className = "tab-favicon";
    favicon.src = tab.favIconUrl || 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="%23ddd"/></svg>';
    favicon.onerror = () => {
      favicon.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="%23ddd"/></svg>';
    };

    const tabInfo = document.createElement("div");
    tabInfo.className = "tab-info";

    let infoHTML = `
      <div class="tab-title">${tab.title}</div>
      <div class="tab-url">${tab.url}</div>
    `;

    // Add debug reason if available
    if (DEBUG_MODE && showOnlyMatched && currentMatchReasons[tab.url]) {
      infoHTML += `<div class="tab-reason">→ ${currentMatchReasons[tab.url]}</div>`;
    }

    tabInfo.innerHTML = infoHTML;

    tabContent.appendChild(favicon);
    tabContent.appendChild(tabInfo);

    const closeBtn = document.createElement("button");
    closeBtn.className = "close-btn";
    closeBtn.textContent = "×";
    closeBtn.title = "Close this tab";
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    };

    // Handle row clicks
    tabItem.onclick = (e) => {
      // Don't do anything if clicking the checkbox itself or close button
      if ((checkbox && e.target === checkbox) || e.target === closeBtn) {
        return;
      }

      // If clicking on tab content (title/url/favicon), switch to tab
      if (e.target.closest('.tab-content')) {
        chrome.tabs.update(tab.id, { active: true });
        chrome.tabs.get(tab.id, (tab) => {
          chrome.windows.update(tab.windowId, { focused: true });
        });
        window.close();
      } else if (checkbox) {
        // Otherwise toggle checkbox (only if in filtered mode)
        checkbox.checked = !checkbox.checked;
        updateCloseAllButton();
      }
    };

    if (checkbox) {
      tabItem.appendChild(checkbox);
    }
    tabItem.appendChild(tabContent);
    tabItem.appendChild(closeBtn);

    resultsDiv.appendChild(tabItem);
  });

  updateCloseAllButton();
}

function showSettingsScreen() {
  document.getElementById("mainScreen").style.display = "none";
  document.getElementById("settingsScreen").style.display = "block";
  document.getElementById("apiKeyInput").focus();
}

function showMainScreen() {
  document.getElementById("settingsScreen").style.display = "none";
  document.getElementById("mainScreen").style.display = "block";
  document.getElementById("userQuery").focus();
}

function showPresetsDropdown() {
  const dropdown = document.getElementById("presetsDropdown");
  dropdown.innerHTML = "";

  let hasItems = false;

  // Show presets first
  if (presets.length > 0) {
    const header = document.createElement("div");
    header.className = "preset-section-header";
    header.textContent = "Presets (Del to remove)";
    dropdown.appendChild(header);

    presets.forEach((preset, index) => {
      const item = document.createElement("div");
      item.className = "preset-item";
      item.dataset.index = index;
      item.dataset.type = "preset";
      item.innerHTML = `
        <span class="preset-icon">⭐</span>
        <span class="preset-text">${preset}</span>
        <span class="preset-remove" title="Remove preset">×</span>
      `;

      const removeBtn = item.querySelector(".preset-remove");
      removeBtn.onclick = async (e) => {
        e.stopPropagation();
        await removePreset(preset);
        showPresetsDropdown();
      };

      item.onclick = (e) => {
        if (!e.target.classList.contains("preset-remove")) {
          selectDropdownItem(preset);
        }
      };

      dropdown.appendChild(item);
    });
    hasItems = true;
  }

  // Show recent searches
  if (recentSearches.length > 0) {
    const header = document.createElement("div");
    header.className = "preset-section-header";
    header.textContent = "Recent";
    dropdown.appendChild(header);

    recentSearches.forEach((search, index) => {
      const item = document.createElement("div");
      item.className = "preset-item";
      item.dataset.index = presets.length + index;
      item.dataset.type = "recent";
      item.innerHTML = `
        <span class="preset-icon">🕐</span>
        <span class="preset-text">${search}</span>
      `;
      item.onclick = () => selectDropdownItem(search);
      dropdown.appendChild(item);
    });
    hasItems = true;
  }

  if (hasItems) {
    // Add keyboard shortcuts hint at the bottom
    const footer = document.createElement("div");
    footer.className = "preset-section-header";
    footer.style.borderTop = "1px solid #e0e0e0";
    footer.style.borderBottom = "none";
    footer.textContent = "Ctrl+S to save • ↑↓ to navigate • Enter to select";
    dropdown.appendChild(footer);

    dropdown.classList.add("active");
    // Select first item
    const firstItem = dropdown.querySelector(".preset-item");
    if (firstItem) firstItem.classList.add("selected");
  }
}

function hidePresetsDropdown() {
  document.getElementById("presetsDropdown").classList.remove("active");
}

function selectDropdownItem(query) {
  document.getElementById("userQuery").value = query;
  hidePresetsDropdown();
  document.getElementById("submit").click();
}

function navigateDropdown(direction) {
  const dropdown = document.getElementById("presetsDropdown");
  const items = dropdown.querySelectorAll(".preset-item");
  if (items.length === 0) return;

  const selected = dropdown.querySelector(".preset-item.selected");
  let nextIndex = 0;

  if (selected) {
    const currentIndex = Array.from(items).indexOf(selected);
    nextIndex = direction === "down"
      ? (currentIndex + 1) % items.length
      : (currentIndex - 1 + items.length) % items.length;
    selected.classList.remove("selected");
  }

  items[nextIndex].classList.add("selected");
  items[nextIndex].scrollIntoView({ block: "nearest" });
}

function selectCurrentDropdownItem() {
  const selected = document.querySelector(".preset-item.selected");
  if (selected) {
    const query = selected.querySelector(".preset-text").textContent;
    selectDropdownItem(query);
  }
}

async function initializeApp() {
  // Get all open tabs
  allTabs = await getAllTabs();

  // Display all tabs on initial load
  displayResults([], false);

  // Auto-focus input field
  document.getElementById("userQuery").focus();
}

window.addEventListener("load", async () => {
  // Check if chrome.storage is available
  if (!chrome?.storage?.local) {
    console.error("Chrome storage API not available. Please reload the extension.");
    document.body.innerHTML = `
      <div style="padding: 16px;">
        <h2>Error</h2>
        <p>Chrome storage API is not available. Please:</p>
        <ol>
          <li>Go to <code>chrome://extensions</code></li>
          <li>Find "Close Tabs AI"</li>
          <li>Click the reload button</li>
        </ol>
      </div>
    `;
    return;
  }

  // Load API key
  await loadApiKey();

  // Load presets and recent searches
  await loadPresets();
  await loadRecentSearches();

  // Show appropriate screen
  if (!API_KEY) {
    showSettingsScreen();
  } else {
    showMainScreen();
    await initializeApp();
  }

  // Settings button handler
  document.getElementById("settingsBtn").addEventListener("click", () => {
    showSettingsScreen();
    document.getElementById("apiKeyInput").value = API_KEY;
  });

  // Back button handler
  document.getElementById("backBtn").addEventListener("click", () => {
    showMainScreen();
  });

  // Save API key button handler
  document.getElementById("saveApiKey").addEventListener("click", async () => {
    const key = document.getElementById("apiKeyInput").value.trim();
    if (!key) {
      alert("Please enter an API key");
      return;
    }
    await saveApiKey(key);
    showMainScreen();
    await initializeApp();
  });

  // Allow Enter key to save API key
  document.getElementById("apiKeyInput").addEventListener("keypress", (event) => {
    if (event.key === "Enter") {
      document.getElementById("saveApiKey").click();
    }
  });

  const handleSubmit = async () => {
    const userQuery = document.getElementById("userQuery").value;

    if (!userQuery.trim()) {
      clearSearch();
      return;
    }

    const spinner = document.getElementById("spinner");
    const resultsDiv = document.getElementById("results");
    const submitButton = document.getElementById("submit");
    const tabCountDiv = document.getElementById("tabCount");
    const actionsDiv = document.getElementById("actions");

    // Show spinner, disable button, hide tab count and actions
    spinner.classList.add("active");
    submitButton.disabled = true;
    resultsDiv.innerHTML = "";
    tabCountDiv.style.display = "none";
    actionsDiv.style.display = "none";
    // Skip filter button in tab order when results are showing
    submitButton.tabIndex = -1;

    try {
      const matchedUrls = await filterTabs(userQuery, allTabs);
      currentMatchedUrls = matchedUrls;
      displayResults(matchedUrls, true);
      tabCountDiv.style.display = "block";
      // Add to recent searches
      await addRecentSearch(userQuery);
    } catch (error) {
      resultsDiv.innerHTML = `<div style="color: red; padding: 10px;">Error: ${error.message}</div>`;
      currentMatchedUrls = [];
      currentMatchReasons = {};
      tabCountDiv.style.display = "block";
      // Restore filter button in tab order
      submitButton.tabIndex = 0;
    } finally {
      // Hide spinner, enable button
      spinner.classList.remove("active");
      submitButton.disabled = false;
    }
  };

  document.getElementById("submit").addEventListener("click", handleSubmit);

  const inputField = document.getElementById("userQuery");

  inputField.addEventListener("keydown", async (event) => {
    const dropdown = document.getElementById("presetsDropdown");
    const dropdownActive = dropdown.classList.contains("active");
    const resultsDiv = document.getElementById("results");
    const isFiltered = currentMatchedUrls.length > 0;

    // Navigate dropdown if active
    if (dropdownActive) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        navigateDropdown("down");
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        navigateDropdown("up");
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        selectCurrentDropdownItem();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        hidePresetsDropdown();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        const selected = document.querySelector(".preset-item.selected");
        if (selected && selected.dataset.type === "preset") {
          const query = selected.querySelector(".preset-text").textContent;
          removePreset(query);
          showPresetsDropdown();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "s") {
        event.preventDefault();
        const selected = document.querySelector(".preset-item.selected");
        if (selected && selected.dataset.type === "recent") {
          const query = selected.querySelector(".preset-text").textContent;
          await addPreset(query);
          showPresetsDropdown();
        }
        return;
      }
    }

    // Navigate results if in filtered mode and dropdown not active
    if (!dropdownActive && isFiltered && (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === " " || event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();

      const tabItems = Array.from(resultsDiv.querySelectorAll(".tab-item"));
      if (tabItems.length === 0) return;

      let focused = resultsDiv.querySelector(".tab-item.focused");
      let focusedIndex = focused ? tabItems.indexOf(focused) : -1;

      if (event.key === "ArrowDown") {
        // Move focus down
        if (focusedIndex < tabItems.length - 1) {
          if (focused) focused.classList.remove("focused");
          focusedIndex++;
          tabItems[focusedIndex].classList.add("focused");
          tabItems[focusedIndex].scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
        return;
      }

      if (event.key === "ArrowUp") {
        // Move focus up
        if (focusedIndex > 0) {
          if (focused) focused.classList.remove("focused");
          focusedIndex--;
          tabItems[focusedIndex].classList.add("focused");
          tabItems[focusedIndex].scrollIntoView({ block: "nearest", behavior: "smooth" });
        } else if (focusedIndex === -1 && tabItems.length > 0) {
          // No focus yet, focus first item
          tabItems[0].classList.add("focused");
          tabItems[0].scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
        return;
      }

      if (event.key === " ") {
        // Toggle checkbox on focused item
        if (focused) {
          const checkbox = focused.querySelector('input[type="checkbox"]');
          if (checkbox) {
            checkbox.checked = !checkbox.checked;
            updateCloseAllButton();
          }
        }
        return;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        // Close focused tab
        if (focused) {
          const closeBtn = focused.querySelector(".close-btn");
          if (closeBtn) {
            closeBtn.click();
          }
        }
        return;
      }
    }

    // Show dropdown on arrow down when input is empty and not in filtered mode
    if (event.key === "ArrowDown" && !inputField.value.trim() && !dropdownActive && !isFiltered) {
      event.preventDefault();
      showPresetsDropdown();
      return;
    }

    // Save as preset with Ctrl/Cmd+S
    if ((event.ctrlKey || event.metaKey) && event.key === "s") {
      event.preventDefault();
      const query = inputField.value.trim();
      if (query) {
        addPreset(query);
        alert("Saved as preset!");
      }
      return;
    }

    // Normal escape behavior
    if (event.key === "Escape") {
      event.preventDefault();
      if (inputField.value.trim() || currentMatchedUrls.length > 0) {
        // If input has content or showing results, clear it
        clearSearch();
      } else {
        // If input is empty and no results, close the popup
        window.close();
      }
    }

    // Hide dropdown when typing
    if (dropdownActive && event.key.length === 1) {
      hidePresetsDropdown();
    }
  });

  inputField.addEventListener("keypress", (event) => {
    if (event.key === "Enter") {
      handleSubmit();
    }
  });

  // Global escape handler for closing popup when not in input
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && document.activeElement !== inputField) {
      window.close();
    }
  });

  // Close All button handler
  document.getElementById("closeAllBtn").addEventListener("click", closeSelectedTabs);

  // Close All button keyboard navigation
  document.getElementById("closeAllBtn").addEventListener("keydown", (event) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const resultsDiv = document.getElementById("results");
      const scrollAmount = 50; // pixels to scroll
      if (event.key === "ArrowUp") {
        resultsDiv.scrollBy({ top: -scrollAmount, behavior: "smooth" });
      } else {
        resultsDiv.scrollBy({ top: scrollAmount, behavior: "smooth" });
      }
    }
  });

  // Auto-focus Close button when Tab is pressed from input with results
  document.getElementById("userQuery").addEventListener("keydown", (event) => {
    if (event.key === "Tab" && currentMatchedUrls.length > 0) {
      event.preventDefault();
      document.getElementById("closeAllBtn").focus();
    }
  });

  // Listen for checkbox changes
  document.getElementById("results").addEventListener("change", (event) => {
    if (event.target.type === "checkbox") {
      updateCloseAllButton();
    }
  });

  // Close dropdown when clicking outside
  document.addEventListener("click", (event) => {
    const dropdown = document.getElementById("presetsDropdown");
    const inputWrapper = document.querySelector(".input-wrapper");
    if (dropdown.classList.contains("active") && !inputWrapper.contains(event.target)) {
      hidePresetsDropdown();
    }
  });
});
