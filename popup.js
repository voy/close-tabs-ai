const API_KEY = "REDACTED_API_KEY";
const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp:generateContent?key=${API_KEY}`;

let DEBUG_MODE = true; // Set to true to see why tabs were matched

let allTabs = [];
let currentMatchedUrls = [];
let currentMatchReasons = {}; // Store reasons for each matched URL

async function getAllTabs() {
  return new Promise((resolve) => {
    chrome.tabs.query({}, (tabs) => {
      resolve(tabs.map(tab => ({
        url: tab.url,
        title: tab.title,
        id: tab.id,
        favIconUrl: tab.favIconUrl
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
}

async function filterTabs(userQuery, tabs) {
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

  tabsToShow.forEach(tab => {
    const tabItem = document.createElement("div");
    tabItem.className = 'tab-item';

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

window.addEventListener("load", async () => {
  // Get all open tabs
  allTabs = await getAllTabs();

  // Display all tabs on initial load
  displayResults([], false);

  // Auto-focus input field
  document.getElementById("userQuery").focus();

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

    try {
      const matchedUrls = await filterTabs(userQuery, allTabs);
      currentMatchedUrls = matchedUrls;
      displayResults(matchedUrls, true);
      tabCountDiv.style.display = "block";
    } catch (error) {
      resultsDiv.innerHTML = `<div style="color: red; padding: 10px;">Error: ${error.message}</div>`;
      currentMatchedUrls = [];
      currentMatchReasons = {};
      tabCountDiv.style.display = "block";
    } finally {
      // Hide spinner, enable button
      spinner.classList.remove("active");
      submitButton.disabled = false;
    }
  };

  document.getElementById("submit").addEventListener("click", handleSubmit);

  const inputField = document.getElementById("userQuery");

  inputField.addEventListener("keydown", (event) => {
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

  // Listen for checkbox changes
  document.getElementById("results").addEventListener("change", (event) => {
    if (event.target.type === "checkbox") {
      updateCloseAllButton();
    }
  });
});
