/**
 * app.js — Главный контроллер пользовательского интерфейса (v1.5.7)
 */

const INFLOW_DRAFT_KEY = "draft_inflow_form";
const UI_THEME_KEY = "ui_theme";
const UI_DENSITY_KEY = "ui_density";

let statusChartInstance = null;
let inflowMode = "single"; // "single" | "batch"
let batchRows = [{ serial_number: "", imei: "", account_number: "", order_date: "" }];
let warehouseCurrentPage = 1;
let activeInventoryId = null;
let inventoryFilter = "all"; // "all" | "pending" | "mismatch" | "nodocs"
let currentCardSN = null;
let qrScannerInstance = null;
let qrScannerBusy = false;
let qrScannerConfig = { targetId: null, continuous: false, lastScanned: "", lastTime: 0 };

// Инициализация при загрузке страницы
document.addEventListener("DOMContentLoaded", async () => {
  const verEl = document.getElementById("app-version-badge");
  if (verEl) verEl.textContent = window.APP_VERSION || "v1.5.7";

  syncThemeUI();
  syncDensityUI();

  window.db.onSyncStatusChange = updateSyncStatusBadge;
  window.db.onPinInvalidated = () => {
    syncEditorModeUI();
    renderAllViews();
    showToast("Неверный PIN-код редактора", "error");
  };

  window.addEventListener("offline", () => {
    updateSyncStatusBadge("offline");
    showToast("Потеряно соединение с интернетом. Изменения не смогут сохраниться до восстановления сети.", "error");
  });

  window.addEventListener("online", () => {
    updateSyncStatusBadge(window.db.syncStatus === "offline" ? "synced" : window.db.syncStatus);
    showToast("Соединение с интернетом восстановлено", "info");
  });

  initEditorModeUI();
  initIcons();
  initNavigation();
  initForms();
  initWarehouse();
  initMovements();
  initSettings();
  initQuickModals();
  initInventory();
  initQrScanner();
  initPrintLabels();
  setTodayDates();
  restoreInflowDraftIfExists();

  if (navigator.onLine === false) {
    updateSyncStatusBadge("offline");
  }

  const btnRefresh = document.getElementById("btn-refresh-data");
  if (btnRefresh) {
    btnRefresh.addEventListener("click", async () => {
      await syncFromServer(true);
    });
  }

  try {
    await window.db.init();
    renderAllViews();
    populateEditorsDatalist();
  } catch (err) {
    showToast("Ошибка подключения к Supabase: " + err.message, "error");
  }

  // Тихая фоновая синхронизация каждые 60 секунд без сброса вводимых данных
  setInterval(async () => {
    if (document.visibilityState === "visible" && navigator.onLine !== false) {
      await silentBackgroundSync();
    }
  }, 60000);
});

async function silentBackgroundSync() {
  try {
    await window.db.refresh();
    const activeEl = document.activeElement;
    const activeTab = document.querySelector(".tab-pane.active")?.id;

    // Не перерисовываем активные формы/списки, если пользователь прямо сейчас вводит данные
    renderDashboard();
    if (activeTab === "tab-warehouse" && !(activeEl && activeEl.closest("#warehouse-table-body, #warehouse-cards-mobile"))) {
      renderWarehouse();
    } else if (activeTab === "tab-movements") {
      renderMovements();
    } else if (activeTab === "tab-settings" && !(activeEl && activeEl.closest("#tab-settings input, #tab-settings select"))) {
      renderSettings();
    } else if (activeTab === "tab-inventory" && window.db.isSuperEditorMode() && !(activeEl && activeEl.closest("#tab-inventory input, #tab-inventory textarea"))) {
      renderInventoryTab();
    }

    if (!(activeEl && activeEl.closest("#tab-operations"))) {
      refreshFormDropdowns();
    }
    populateEditorsDatalist();
  } catch (e) {
    // Ошибка сети уже отразится в индикаторе синхронизации
  }
}

function renderAllViews() {
  const activeTab = document.querySelector(".tab-pane.active")?.id || "tab-dashboard";
  if (activeTab === "tab-dashboard") renderDashboard();
  else if (activeTab === "tab-warehouse") renderWarehouse();
  else if (activeTab === "tab-movements") renderMovements();
  else if (activeTab === "tab-settings") renderSettings();
  else if (activeTab === "tab-inventory" && window.db.isSuperEditorMode()) renderInventoryTab();
  else renderDashboard();

  refreshFormDropdowns();
  populateEditorsDatalist();
  initIcons();
}

function updateSyncStatusBadge(status) {
  const badge = document.getElementById("sync-status-badge");
  if (!badge) return;
  if (status === "saving") {
    badge.className = "inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200/80";
    badge.innerHTML = `<svg class="w-3.5 h-3.5 animate-spin shrink-0 text-amber-600" viewBox="0 0 24 24" fill="none"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"></path></svg><span class="hidden xl:inline">Обновление...</span>`;
  } else if (status === "offline") {
    badge.className = "inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-300";
    badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-600 animate-pulse"></span><span class="hidden xl:inline">Ошибка сети</span>`;
  } else if (status === "error") {
    badge.className = "inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200/80";
    badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-500"></span><span class="hidden xl:inline">Ошибка</span>`;
  } else {
    badge.className = "inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80";
    badge.innerHTML = `<span class="relative flex h-2 w-2"><span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span><span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span></span><span class="hidden xl:inline">Синхронизировано</span>`;
  }
}

async function syncFromServer(showNotify = false) {
  try {
    await window.db.refresh();
    renderAllViews();
    if (showNotify) {
      showToast("Данные обновлены из Supabase", "info");
    }
  } catch (e) {
    showToast("Не удалось обновить данные из Supabase: " + e.message, "error");
  }
}

function initIcons() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function setButtonLoading(btn, isLoading, loadingText = "Сохранение...") {
  if (!btn) return;
  if (isLoading) {
    btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> <span>${loadingText}</span>`;
    initIcons();
  } else {
    btn.disabled = false;
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
      initIcons();
    }
  }
}

// ----------------------------------------------------------------------------
// 0. Тема оформления (Светлая / Тёмная)
// ----------------------------------------------------------------------------
function setUITheme(theme) {
  const clean = theme === "dark" ? "dark" : "light";
  localStorage.setItem(UI_THEME_KEY, clean);
  if (clean === "dark") {
    document.documentElement.classList.add("dark");
  } else {
    document.documentElement.classList.remove("dark");
  }
  syncThemeUI();
}

function syncThemeUI() {
  const isDark = document.documentElement.classList.contains("dark");
  const btnLight = document.getElementById("btn-theme-light");
  const btnDark = document.getElementById("btn-theme-dark");
  if (btnLight && btnDark) {
    if (isDark) {
      btnDark.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 bg-indigo-600 text-white shadow-2xs";
      btnLight.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 text-slate-500 hover:text-slate-800";
    } else {
      btnLight.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 bg-white text-indigo-600 shadow-2xs";
      btnDark.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 text-slate-600 hover:text-indigo-600";
    }
  }
}

function setUIDensity(density) {
  const clean = density === "compact" ? "compact" : "normal";
  localStorage.setItem(UI_DENSITY_KEY, clean);
  if (clean === "compact") {
    document.documentElement.classList.add("compact");
  } else {
    document.documentElement.classList.remove("compact");
  }
  syncDensityUI();
}

function syncDensityUI() {
  const isCompact = document.documentElement.classList.contains("compact");
  const btnNormal = document.getElementById("btn-density-normal");
  const btnCompact = document.getElementById("btn-density-compact");
  if (btnNormal && btnCompact) {
    if (isCompact) {
      btnCompact.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 bg-indigo-600 text-white shadow-2xs";
      btnNormal.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 text-slate-500 hover:text-slate-800";
    } else {
      btnNormal.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 bg-white text-indigo-600 shadow-2xs";
      btnCompact.className = "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 text-slate-600 hover:text-indigo-600";
    }
  }
}

// ----------------------------------------------------------------------------
// 0.1 Режим редактора (Имя + PIN в sessionStorage) / Режим просмотра
// ----------------------------------------------------------------------------
function populateEditorsDatalist() {
  const sel = document.getElementById("input-editor-name");
  if (!sel) return;
  const currentVal = sel.value;
  const editors = window.db.getEditors();
  sel.innerHTML = `<option value="">-- Выберите редактора --</option>` +
    editors.map(ed => `<option value="${escapeAttr(ed.name)}">${ed.name}</option>`).join("");
  if (currentVal) sel.value = currentVal;
}

function syncEditorModeUI() {
  const isEditor = window.db.isEditorMode();
  const isSuper = window.db.isSuperEditorMode();
  const editorName = window.db.getEditorName();
  const statusText = document.getElementById("admin-mode-status-text");
  const headerName = document.getElementById("header-editor-name");
  const migrationCard = document.getElementById("local-migration-card");

  if (isEditor) {
    document.body.classList.add("editor-enabled", "admin-enabled");
    document.body.classList.toggle("super-editor-enabled", isSuper);
    if (headerName) headerName.textContent = `${isSuper ? "С-редактор" : "Редактор"}: ${editorName}`;
    if (statusText) {
      statusText.innerHTML = `<span class="text-emerald-600 font-bold flex items-center gap-1.5"><i data-lucide="unlock" class="w-4 h-4"></i> ${isSuper ? "С-РЕДАКТОР" : "РЕЖИМ РЕДАКТОРА"} (${editorName})</span>`;
    }
  } else {
    document.body.classList.remove("editor-enabled", "admin-enabled", "super-editor-enabled");
    if (headerName) headerName.textContent = "";
    if (statusText) {
      statusText.innerHTML = `<span class="text-slate-500 font-medium flex items-center gap-1.5"><i data-lucide="lock" class="w-4 h-4"></i> ТОЛЬКО ПРОСМОТР</span>`;
    }
    const activeInv = document.getElementById("tab-inventory");
    if (activeInv && activeInv.classList.contains("active")) {
      switchMainTab("tab-dashboard");
    }
  }

  if (migrationCard) {
    if (isEditor && window.db.hasLegacyLocalData()) {
      migrationCard.classList.remove("hidden");
    } else {
      migrationCard.classList.add("hidden");
    }
  }

  ["form-inflow", "form-issue", "form-install", "form-return"].forEach(formId => {
    const form = document.getElementById(formId);
    if (!form) return;
    form.querySelectorAll("input, select, textarea").forEach(el => {
      el.disabled = !isEditor;
    });
  });

  initIcons();
}

function openEditorPinModal() {
  populateEditorsDatalist();
  const modal = document.getElementById("modal-editor-pin");
  const nameSelect = document.getElementById("input-editor-name");
  const pinInput = document.getElementById("input-editor-pin");
  if (modal) modal.classList.remove("hidden");
  if (pinInput) pinInput.value = "";
  if (nameSelect) {
    nameSelect.value = "";
    setTimeout(() => nameSelect.focus(), 50);
  }
}

function lockEditorMode() {
  window.db.clearEditorPin();
  syncEditorModeUI();
  renderAllViews();
  showToast("Режим редактора заблокирован (Только просмотр)", "info");
}

function initEditorModeUI() {
  const btnOpen = document.getElementById("btn-open-editor-pin");
  const btnLock = document.getElementById("btn-lock-editor");
  const btnClose = document.getElementById("btn-close-editor-pin");
  const modal = document.getElementById("modal-editor-pin");
  const formPin = document.getElementById("form-editor-pin");

  if (btnOpen) btnOpen.addEventListener("click", openEditorPinModal);
  if (btnLock) btnLock.addEventListener("click", lockEditorMode);
  if (btnClose && modal) btnClose.addEventListener("click", () => modal.classList.add("hidden"));

  if (formPin) {
    formPin.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById("btn-submit-editor-login");
      setButtonLoading(submitBtn, true, "Проверка...");
      try {
        const nameVal = document.getElementById("input-editor-name").value.trim();
        const pinVal = document.getElementById("input-editor-pin").value.trim();
        const loginRes = await window.db.loginEditor(nameVal, pinVal);
        const canonicalName = loginRes.name;
        if (modal) modal.classList.add("hidden");
        syncEditorModeUI();
        renderAllViews();
        showToast(
          loginRes.is_super_editor
            ? `Добро пожаловать, ${canonicalName}! Активирован режим С-редактора.`
            : `Добро пожаловать, ${canonicalName}! Режим редактора активирован.`,
          "success"
        );
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }

  syncEditorModeUI();
}

// ----------------------------------------------------------------------------
// 1. Навигация по табам (Десктоп + Мобильный таб-бар)
// ----------------------------------------------------------------------------
function switchMainTab(targetId) {
  if (targetId === "tab-inventory" && !window.db.isSuperEditorMode()) {
    targetId = "tab-dashboard";
  }
  const allNavLinks = document.querySelectorAll(".nav-link, .mobile-nav-link");
  const tabPanes = document.querySelectorAll(".tab-pane");

  allNavLinks.forEach(l => {
    if (l.getAttribute("data-tab") === targetId) l.classList.add("active");
    else l.classList.remove("active");
  });

  tabPanes.forEach(pane => {
    pane.classList.remove("active");
    if (pane.id === targetId) pane.classList.add("active");
  });

  window.scrollTo({ top: 0, behavior: "smooth" });

  if (targetId === "tab-dashboard") renderDashboard();
  else if (targetId === "tab-warehouse") renderWarehouse();
  else if (targetId === "tab-movements") renderMovements();
  else if (targetId === "tab-operations") refreshFormDropdowns();
  else if (targetId === "tab-inventory") renderInventoryTab();
  else if (targetId === "tab-settings") renderSettings();

  initIcons();
}

function initNavigation() {
  const allNavLinks = document.querySelectorAll(".nav-link, .mobile-nav-link");
  allNavLinks.forEach(link => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      switchMainTab(link.getAttribute("data-tab"));
    });
  });
}

function setTodayDates() {
  const now = new Date();
  const localIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString();
  const today = localIso.slice(0, 10);
  const nowTime = localIso.replace("T", " ").slice(0, 16);
  const nowLocalInput = localIso.slice(0, 16);

  document.querySelectorAll(".input-today-date").forEach(input => {
    if (!input.value) input.value = today;
  });
  document.querySelectorAll(".input-now-datetime").forEach(input => {
    if (!input.value) input.value = nowTime;
  });
  document.querySelectorAll(".input-now-datetime-local").forEach(input => {
    if (!input.value) input.value = nowLocalInput;
  });
}

// ----------------------------------------------------------------------------
// 2. Дашборд (Свод) + Кликабельные KPI
// ----------------------------------------------------------------------------
function initDashboard() {
  renderDashboard();
}

function openWarehouseWithPreset(preset) {
  switchMainTab("tab-warehouse");
  const statusSelect = document.getElementById("filter-warehouse-status");
  const searchInput = document.getElementById("search-warehouse");
  const typeSelect = document.getElementById("filter-warehouse-type");
  const empSelect = document.getElementById("filter-warehouse-employee");
  const docSelect = document.getElementById("filter-warehouse-doc");

  if (searchInput) searchInput.value = "";
  if (typeSelect) typeSelect.value = "";
  if (empSelect) empSelect.value = "";
  if (docSelect) docSelect.value = "";

  if (statusSelect) {
    if (preset === "search_dz") {
      statusSelect.value = "__search_dz__";
    } else {
      const targetName =
        preset === "warehouse" ? "на складе" :
        preset === "employee" ? "выдано сотруднику" :
        preset === "written_off" ? "списано" : "";
      const st = window.db.getStatusByName(targetName);
      statusSelect.value = st ? String(st.id) : "";
    }
  }
  warehouseCurrentPage = 1;
  renderWarehouse();
}

function renderDashboard() {
  const analytics = window.db.getDashboardAnalytics();

  document.getElementById("kpi-total").innerText = analytics.kpis.total;
  document.getElementById("kpi-warehouse").innerText = analytics.kpis.warehouse;
  document.getElementById("kpi-subscriber").innerText = analytics.kpis.subscriber;
  document.getElementById("kpi-employee").innerText = analytics.kpis.employee;
  document.getElementById("kpi-search-dz").innerText = analytics.kpis.search_dz;
  document.getElementById("kpi-written-off").innerText = analytics.kpis.written_off;

  renderStatusChart(analytics.warehouseTypeOperatorBreakdown);
  renderEmployeeHoldings(analytics.employeeHoldings);
  renderRecentMovements(analytics.recentMovements);
}

function renderStatusChart(breakdown) {
  const ctx = document.getElementById("statusChart");
  if (!ctx) return;

  const list = Array.isArray(breakdown) ? breakdown : [];
  const labels = list.map(d => `${d.type_name} (${d.total})`);
  const totalAltel = list.reduce((sum, d) => sum + (d.altel || 0), 0);
  const totalKcell = list.reduce((sum, d) => sum + (d.kcell || 0), 0);
  const totalNone = list.reduce((sum, d) => sum + (d.none || 0), 0);

  if (statusChartInstance) {
    statusChartInstance.destroy();
  }

  statusChartInstance = new Chart(ctx, {
    type: "bar",
    data: {
      labels: labels.length ? labels : ["Нет остатков на складе"],
      datasets: [
        {
          label: `Altel (${totalAltel} шт.)`,
          data: list.length ? list.map(d => d.altel || 0) : [0],
          backgroundColor: "#d946ef",
          borderRadius: 4
        },
        {
          label: `Kcell (${totalKcell} шт.)`,
          data: list.length ? list.map(d => d.kcell || 0) : [0],
          backgroundColor: "#0ea5e9",
          borderRadius: 4
        },
        {
          label: `Без оператора (${totalNone} шт.)`,
          data: list.length ? list.map(d => d.none || 0) : [0],
          backgroundColor: "#94a3b8",
          borderRadius: 4
        }
      ]
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          stacked: true,
          beginAtZero: true,
          ticks: { precision: 0, font: { size: 11 } },
          grid: { color: "rgba(148, 163, 184, 0.15)" }
        },
        y: {
          stacked: true,
          ticks: { font: { family: "'Inter', sans-serif", size: 11 } },
          grid: { display: false }
        }
      },
      plugins: {
        legend: {
          position: "bottom",
          labels: {
            font: { family: "'Inter', sans-serif", size: 11 },
            padding: 10,
            usePointStyle: true,
            boxWidth: 8
          }
        },
        tooltip: {
          callbacks: {
            label: function(context) {
              return ` ${context.dataset.label}: ${context.raw || 0} шт.`;
            }
          }
        }
      }
    }
  });
}

function renderEmployeeHoldings(holdings) {
  const container = document.getElementById("employee-holdings-container");
  if (!container) return;

  if (holdings.length === 0) {
    container.innerHTML = `<tr><td colspan="4" class="px-4 py-6 text-center text-gray-400 text-sm">Нет активных сотрудников в справочнике</td></tr>`;
    return;
  }

  container.innerHTML = holdings.map(h => {
    const typeBadges = Object.entries(h.type_breakdown).map(([typeName, count]) => {
      return `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] sm:text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-100">${typeName}: <b>${count}</b></span>`;
    }).join(" ");

    return `
      <tr class="hover:bg-slate-50 transition border-b border-gray-100 last:border-0">
        <td class="px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold text-gray-800 flex items-center gap-2">
          <div class="w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center font-bold text-xs shrink-0">
            ${h.employee_name.charAt(0)}
          </div>
          <span class="truncate">${h.employee_name}</span>
        </td>
        <td class="px-2 sm:px-4 py-2.5 text-xs sm:text-sm text-center">
          <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold ${h.total_count > 0 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-500'}">
            ${h.total_count}
          </span>
        </td>
        <td class="px-3 sm:px-4 py-2.5 text-xs text-gray-600">
          <div class="flex flex-wrap gap-1">
            ${typeBadges || '<span class="text-gray-400 text-[11px] italic">Нет оборудования</span>'}
          </div>
        </td>
        <td class="px-2 sm:px-4 py-2.5 text-xs text-right">
          ${h.total_count > 0 ? `
            <button onclick="filterWarehouseByEmployee(${h.employee_id})" class="text-xs text-indigo-600 hover:text-indigo-800 font-semibold inline-flex items-center gap-0.5">
              Склад &rarr;
            </button>
          ` : '—'}
        </td>
      </tr>
    `;
  }).join("");
}

function renderRecentMovements(movements) {
  const container = document.getElementById("recent-movements-container");
  if (!container) return;

  if (movements.length === 0) {
    container.innerHTML = `<p class="text-center text-gray-400 text-sm py-4">Нет записей перемещений</p>`;
    return;
  }

  container.innerHTML = movements.map(m => {
    let iconColor = "bg-blue-100 text-blue-600";
    if (m.process_type === "Выдача") iconColor = "bg-amber-100 text-amber-600";
    else if (m.process_type === "Установка") iconColor = "bg-emerald-100 text-emerald-600";
    else if (m.process_type === "Списание") iconColor = "bg-rose-100 text-rose-600";
    else if (m.process_type === "Снятие") iconColor = "bg-indigo-100 text-indigo-600";

    return `
      <div class="flex items-start gap-3 p-3 rounded-xl hover:bg-slate-50 transition border border-slate-100">
        <div class="w-8 h-8 rounded-full ${iconColor} flex items-center justify-center shrink-0 text-xs font-bold mt-0.5">
          ${m.process_type.charAt(0)}
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center justify-between">
            <p class="text-xs font-semibold text-gray-800 truncate">${m.process_type}: <span class="font-mono text-indigo-600 font-bold">${m.equipment_sn}</span></p>
            <span class="text-[10px] text-gray-400">${m.movement_datetime}</span>
          </div>
          <p class="text-xs text-gray-500 truncate">${m.type_name} ${m.employee_name !== "—" ? `&bull; ${m.employee_name}` : ""} ${m.account_number ? `&bull; Л/С: ${m.account_number}` : ""}</p>
          ${m.notes ? `<p class="text-[11px] text-slate-400 mt-1 italic line-clamp-2">${m.notes}</p>` : ''}
        </div>
      </div>
    `;
  }).join("");
}

function filterWarehouseByEmployee(empId) {
  switchMainTab("tab-warehouse");
  const select = document.getElementById("filter-warehouse-employee");
  if (select) {
    select.value = empId;
    warehouseCurrentPage = 1;
    renderWarehouse();
  }
}

// ----------------------------------------------------------------------------
// 3. Хаб операционных форм + Массовый приход + Черновик
// ----------------------------------------------------------------------------
function switchOperationSubtab(targetFormId) {
  const formTabs = document.querySelectorAll(".form-subtab-btn");
  formTabs.forEach(b => {
    if (b.getAttribute("data-form") === targetFormId) {
      b.classList.add("active", "border-indigo-600", "text-indigo-600", "bg-indigo-50/50");
      b.classList.remove("border-transparent", "text-gray-500");
    } else {
      b.classList.remove("active", "border-indigo-600", "text-indigo-600", "bg-indigo-50/50");
      b.classList.add("border-transparent", "text-gray-500");
    }
  });

  document.querySelectorAll(".form-container").forEach(f => f.classList.add("hidden"));
  const targetEl = document.getElementById(targetFormId);
  if (targetEl) targetEl.classList.remove("hidden");
  refreshFormDropdowns();
}

function isInflowSubscriberStatus() {
  const statusEl = document.getElementById("inflow-status");
  if (!statusEl || statusEl.selectedIndex < 0) return false;
  const optText = (statusEl.options[statusEl.selectedIndex]?.text || "").trim().toLowerCase();
  return optText === "у абонента";
}

function syncInflowSubscriberFields() {
  const isSub = isInflowSubscriberStatus();
  const box = document.getElementById("inflow-subscriber-fields");
  const singleAccWrap = document.getElementById("inflow-sub-single-account-wrap");
  const accInput = document.getElementById("inflow-sub-account");
  const orderDateInput = document.getElementById("inflow-sub-order-date");
  const thead = document.getElementById("inflow-batch-thead");

  if (box) box.classList.toggle("hidden", !isSub);
  if (singleAccWrap) singleAccWrap.classList.toggle("hidden", inflowMode === "batch");
  if (accInput) accInput.required = isSub && inflowMode === "single";
  if (orderDateInput) orderDateInput.required = isSub && inflowMode === "single";

  if (thead) {
    thead.innerHTML = isSub
      ? `<tr>
          <th class="px-3 py-2 text-left w-10">#</th>
          <th class="px-3 py-2 text-left">Серийный номер *</th>
          <th class="px-3 py-2 text-left">IMEI</th>
          <th class="px-3 py-2 text-left">Л/С *</th>
          <th class="px-3 py-2 text-left">Дата заказа</th>
          <th class="px-3 py-2 w-10"></th>
        </tr>`
      : `<tr>
          <th class="px-3 py-2 text-left w-10">#</th>
          <th class="px-3 py-2 text-left">Серийный номер *</th>
          <th class="px-3 py-2 text-left">IMEI (необяз.)</th>
          <th class="px-3 py-2 w-10"></th>
        </tr>`;
  }
  if (inflowMode === "batch") {
    renderBatchRows();
  }
}

function setInflowMode(mode) {
  inflowMode = mode === "batch" ? "batch" : "single";
  const btnSingle = document.getElementById("btn-inflow-mode-single");
  const btnBatch = document.getElementById("btn-inflow-mode-batch");
  const singleFields = document.getElementById("inflow-single-fields");
  const batchFields = document.getElementById("inflow-batch-fields");
  const snInput = document.getElementById("inflow-sn");

  if (inflowMode === "batch") {
    if (btnBatch) btnBatch.className = "inflow-mode-btn active px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-indigo-600 shadow-2xs transition";
    if (btnSingle) btnSingle.className = "inflow-mode-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-indigo-600 transition";
    if (singleFields) singleFields.classList.add("hidden");
    if (batchFields) batchFields.classList.remove("hidden");
    if (snInput) snInput.required = false;
  } else {
    if (btnSingle) btnSingle.className = "inflow-mode-btn active px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-indigo-600 shadow-2xs transition";
    if (btnBatch) btnBatch.className = "inflow-mode-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-indigo-600 transition";
    if (singleFields) singleFields.classList.remove("hidden");
    if (batchFields) batchFields.classList.add("hidden");
    if (snInput) snInput.required = true;
  }
  syncInflowSubscriberFields();
}

function renderBatchRows() {
  const tbody = document.getElementById("inflow-batch-rows");
  const countEl = document.getElementById("inflow-batch-count");
  if (!tbody) return;

  if (batchRows.length === 0) {
    batchRows = [{ serial_number: "", imei: "", account_number: "", order_date: "" }];
  }

  const validCount = batchRows.filter(r => r.serial_number && r.serial_number.trim()).length;
  if (countEl) countEl.textContent = `Позиций: ${validCount}`;

  const isEditor = window.db.isEditorMode();
  const isSub = isInflowSubscriberStatus();
  const defaultOrderDate = document.getElementById("inflow-sub-order-date")?.value || new Date().toISOString().slice(0, 10);

  tbody.innerHTML = batchRows.map((row, idx) => `
    <tr class="border-b border-slate-100 last:border-0">
      <td class="px-3 py-1.5 text-xs text-slate-400 font-mono">${idx + 1}</td>
      <td class="px-2 py-1.5">
        <input type="text" data-batch-idx="${idx}" data-batch-field="serial_number" value="${escapeAttr(row.serial_number)}" ${!isEditor ? "disabled" : ""} placeholder="Серийный номер" class="batch-row-input w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:outline-none">
      </td>
      <td class="px-2 py-1.5">
        <input type="text" data-batch-idx="${idx}" data-batch-field="imei" value="${escapeAttr(row.imei)}" ${!isEditor ? "disabled" : ""} placeholder="IMEI (необяз.)" class="batch-row-input w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:outline-none">
      </td>
      ${isSub ? `
        <td class="px-2 py-1.5">
          <input type="text" data-batch-idx="${idx}" data-batch-field="account_number" value="${escapeAttr(row.account_number)}" ${!isEditor ? "disabled" : ""} placeholder="Лицевой счёт" class="batch-row-input w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:outline-none">
        </td>
        <td class="px-2 py-1.5">
          <input type="date" data-batch-idx="${idx}" data-batch-field="order_date" value="${escapeAttr(row.order_date || defaultOrderDate)}" ${!isEditor ? "disabled" : ""} class="batch-row-input w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:outline-none">
        </td>
      ` : ""}
      <td class="px-2 py-1.5 text-right">
        <button type="button" onclick="removeBatchRow(${idx})" class="editor-only p-1 text-slate-400 hover:text-rose-600 rounded transition" title="Удалить строку">
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </td>
    </tr>
  `).join("");

  tbody.querySelectorAll(".batch-row-input").forEach(inp => {
    inp.addEventListener("input", () => {
      const i = Number(inp.getAttribute("data-batch-idx"));
      const f = inp.getAttribute("data-batch-field");
      if (batchRows[i]) {
        batchRows[i][f] = inp.value;
        const cnt = batchRows.filter(r => r.serial_number && r.serial_number.trim()).length;
        if (countEl) countEl.textContent = `Позиций: ${cnt}`;
        saveInflowDraft();
      }
    });
  });

  initIcons();
}

function escapeAttr(val) {
  return String(val || "").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function addBatchRow() {
  batchRows.push({ serial_number: "", imei: "", account_number: "", order_date: "" });
  renderBatchRows();
  saveInflowDraft();
}

function removeBatchRow(idx) {
  if (batchRows.length <= 1) {
    batchRows = [{ serial_number: "", imei: "", account_number: "", order_date: "" }];
  } else {
    batchRows.splice(idx, 1);
  }
  renderBatchRows();
  saveInflowDraft();
}

function parseBatchPasteText(text) {
  const lines = String(text || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const parsed = [];
  lines.forEach(line => {
    const hasDelim = /[;\t]/.test(line);
    const parts = hasDelim
      ? line.split(/[;\t]/).map(p => p.trim())
      : line.split(/[,\s]+/).map(p => p.trim()).filter(Boolean);
    if (parts.length > 0 && parts[0]) {
      parsed.push({
        serial_number: parts[0],
        imei: parts[1] || "",
        account_number: parts[2] || "",
        order_date: parts[3] || ""
      });
    }
  });
  return parsed;
}

function saveInflowDraft() {
  try {
    const draft = {
      mode: inflowMode,
      date: document.getElementById("inflow-date")?.value || "",
      type_id: document.getElementById("inflow-type")?.value || "",
      operator: document.getElementById("inflow-operator")?.value || "",
      warehouse: document.getElementById("inflow-warehouse")?.value || "Основной склад",
      status_id: document.getElementById("inflow-status")?.value || "",
      sub_account: document.getElementById("inflow-sub-account")?.value || "",
      sub_order_date: document.getElementById("inflow-sub-order-date")?.value || "",
      sub_order: document.getElementById("inflow-sub-order")?.value || "",
      doc_number: document.getElementById("inflow-doc-number")?.value || "",
      doc_date: document.getElementById("inflow-doc-date")?.value || "",
      track_trace: Boolean(document.getElementById("inflow-track-trace")?.checked),
      sn: document.getElementById("inflow-sn")?.value || "",
      imei: document.getElementById("inflow-imei")?.value || "",
      notes: document.getElementById("inflow-notes")?.value || "",
      batch_paste: document.getElementById("inflow-batch-paste")?.value || "",
      batch_rows: batchRows
    };
    const hasContent = draft.sn.trim() || draft.imei.trim() || draft.sub_account.trim() || draft.doc_number.trim() || draft.notes.trim() || draft.batch_paste.trim() || batchRows.some(r => r.serial_number.trim());
    if (hasContent) {
      localStorage.setItem(INFLOW_DRAFT_KEY, JSON.stringify(draft));
    }
  } catch (e) {}
}

function clearInflowDraft() {
  localStorage.removeItem(INFLOW_DRAFT_KEY);
  const banner = document.getElementById("inflow-draft-banner");
  if (banner) banner.classList.add("hidden");
}

function restoreInflowDraftIfExists() {
  try {
    const raw = localStorage.getItem(INFLOW_DRAFT_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (!d || typeof d !== "object") return;

    if (d.date) document.getElementById("inflow-date").value = d.date;
    if (d.type_id) document.getElementById("inflow-type").value = d.type_id;
    if (d.operator !== undefined) document.getElementById("inflow-operator").value = d.operator;
    if (d.warehouse) document.getElementById("inflow-warehouse").value = d.warehouse;
    if (d.status_id) document.getElementById("inflow-status").value = d.status_id;
    if (d.sub_account !== undefined && document.getElementById("inflow-sub-account")) document.getElementById("inflow-sub-account").value = d.sub_account;
    if (d.sub_order_date !== undefined && document.getElementById("inflow-sub-order-date")) document.getElementById("inflow-sub-order-date").value = d.sub_order_date;
    if (d.sub_order !== undefined && document.getElementById("inflow-sub-order")) document.getElementById("inflow-sub-order").value = d.sub_order;
    if (d.doc_number !== undefined) document.getElementById("inflow-doc-number").value = d.doc_number;
    if (d.doc_date !== undefined) document.getElementById("inflow-doc-date").value = d.doc_date;
    if (document.getElementById("inflow-track-trace")) document.getElementById("inflow-track-trace").checked = Boolean(d.track_trace);
    if (d.sn !== undefined) document.getElementById("inflow-sn").value = d.sn;
    if (d.imei !== undefined) document.getElementById("inflow-imei").value = d.imei;
    if (d.notes !== undefined) document.getElementById("inflow-notes").value = d.notes;
    if (d.batch_paste !== undefined) document.getElementById("inflow-batch-paste").value = d.batch_paste;
    if (Array.isArray(d.batch_rows) && d.batch_rows.length > 0) {
      batchRows = d.batch_rows;
    }
    setInflowMode(d.mode || "single");
    const banner = document.getElementById("inflow-draft-banner");
    if (banner) banner.classList.remove("hidden");
  } catch (e) {}
}

function initForms() {
  refreshFormDropdowns();

  document.querySelectorAll(".form-subtab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      switchOperationSubtab(btn.getAttribute("data-form"));
    });
  });

  // Переключатели Формы 1 (Поштучно / Массово)
  const btnModeSingle = document.getElementById("btn-inflow-mode-single");
  const btnModeBatch = document.getElementById("btn-inflow-mode-batch");
  if (btnModeSingle) btnModeSingle.addEventListener("click", () => { setInflowMode("single"); saveInflowDraft(); });
  if (btnModeBatch) btnModeBatch.addEventListener("click", () => { setInflowMode("batch"); saveInflowDraft(); });

  const btnAddRow = document.getElementById("btn-add-batch-row");
  if (btnAddRow) btnAddRow.addEventListener("click", addBatchRow);

  const btnParsePaste = document.getElementById("btn-parse-batch-paste");
  if (btnParsePaste) {
    btnParsePaste.addEventListener("click", () => {
      const text = document.getElementById("inflow-batch-paste").value;
      const parsed = parseBatchPasteText(text);
      if (parsed.length === 0) {
        showToast("Не найдено строк для распознавания", "info");
        return;
      }
      const existingNonEmpty = batchRows.filter(r => r.serial_number && r.serial_number.trim());
      batchRows = [...existingNonEmpty, ...parsed];
      renderBatchRows();
      saveInflowDraft();
      showToast(`Распознано позиций: ${parsed.length}`, "success");
    });
  }

  const pasteArea = document.getElementById("inflow-batch-paste");
  if (pasteArea) {
    pasteArea.addEventListener("input", () => {
      const parsed = parseBatchPasteText(pasteArea.value);
      const countEl = document.getElementById("inflow-batch-count");
      const existingValid = batchRows.filter(r => r.serial_number && r.serial_number.trim()).length;
      if (countEl && existingValid === 0) {
        countEl.textContent = `Распознано из текста: ${parsed.length}`;
      }
      saveInflowDraft();
    });
  }

  const inflowStatusSel = document.getElementById("inflow-status");
  if (inflowStatusSel) {
    inflowStatusSel.addEventListener("change", () => {
      syncInflowSubscriberFields();
      saveInflowDraft();
    });
  }

  const btnClearDraft = document.getElementById("btn-clear-inflow-draft");
  if (btnClearDraft) {
    btnClearDraft.addEventListener("click", () => {
      clearInflowDraft();
      document.getElementById("form-inflow").reset();
      document.getElementById("inflow-warehouse").value = "Основной склад";
      batchRows = [{ serial_number: "", imei: "", account_number: "", order_date: "" }];
      setInflowMode("single");
      setTodayDates();
      syncInflowSubscriberFields();
      showToast("Черновик очищен", "info");
    });
  }

  // Автосохранение черновика при изменении полей Формы 1
  const formInflow = document.getElementById("form-inflow");
  if (formInflow) {
    formInflow.querySelectorAll("input, select, textarea").forEach(el => {
      el.addEventListener("input", saveInflowDraft);
      el.addEventListener("change", saveInflowDraft);
    });

    formInflow.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById("inflow-submit-btn");
      setButtonLoading(submitBtn, true);

      try {
        const typeId = document.getElementById("inflow-type").value;
        const statusId = document.getElementById("inflow-status").value;
        const operator = document.getElementById("inflow-operator").value;
        const warehouseName = document.getElementById("inflow-warehouse").value.trim() || "Основной склад";
        const date = document.getElementById("inflow-date").value;
        const docNumber = document.getElementById("inflow-doc-number").value.trim();
        const docDate = document.getElementById("inflow-doc-date").value;
        const inTrackTrace = document.getElementById("inflow-track-trace").checked;
        const notes = document.getElementById("inflow-notes").value.trim();
        const subAccount = document.getElementById("inflow-sub-account")?.value.trim() || "";
        const subOrderDate = document.getElementById("inflow-sub-order-date")?.value || "";
        const subOrder = document.getElementById("inflow-sub-order")?.value.trim() || "";

        if (inflowMode === "batch") {
          let itemsToSave = batchRows.filter(r => r.serial_number && r.serial_number.trim());
          const pasteText = document.getElementById("inflow-batch-paste").value.trim();
          if (itemsToSave.length === 0 && pasteText) {
            itemsToSave = parseBatchPasteText(pasteText);
          }

          const created = await window.db.addEquipmentBatch({
            equipment_type_id: typeId,
            status_id: statusId,
            operator: operator || null,
            warehouse_name: warehouseName,
            received_date: date,
            order_date: subOrderDate || date || null,
            receipt_doc_number: docNumber || null,
            receipt_doc_date: docDate || null,
            in_track_trace: inTrackTrace
          }, itemsToSave, notes || "Массовый приход партии");

          showToast(`Успешно оприходовано позиций: ${created.length}!`, "success");
          clearInflowDraft();
          formInflow.reset();
          document.getElementById("inflow-warehouse").value = warehouseName;
          batchRows = [{ serial_number: "", imei: "", account_number: "", order_date: "" }];
          renderBatchRows();
          setTodayDates();
          refreshFormDropdowns();
          renderDashboard();
        } else {
          const sn = document.getElementById("inflow-sn").value.trim();
          const imei = document.getElementById("inflow-imei").value.trim();

          await window.db.addEquipment({
            serial_number: sn,
            imei: imei || null,
            equipment_type_id: typeId,
            operator: operator || null,
            status_id: statusId,
            warehouse_name: warehouseName,
            received_date: date,
            current_account_number: subAccount || null,
            order_date: subOrderDate || null,
            current_order_number: subOrder || null,
            receipt_doc_number: docNumber || null,
            receipt_doc_date: docDate || null,
            in_track_trace: inTrackTrace
          }, true, notes || "Первичное оприходование");

          showToast(`Оборудование ${sn} успешно добавлено!`, "success");
          clearInflowDraft();
          formInflow.reset();
          document.getElementById("inflow-warehouse").value = warehouseName;
          setTodayDates();
          refreshFormDropdowns();
          renderDashboard();
        }
      } catch (err) {
        // При ошибке поля НЕ очищаем, черновик остаётся сохранённым
        showToast(err.message, "error");
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }

  // Форма 2: Выдача / Передача
  const transferTypeSelect = document.getElementById("issue-transfer-type");
  const issueEmployeeSelect = document.getElementById("issue-employee");
  const issueEmployeeReq = document.getElementById("issue-employee-req");
  if (transferTypeSelect && issueEmployeeSelect) {
    transferTypeSelect.addEventListener("change", () => {
      const isFull = transferTypeSelect.value === "Полная передача";
      issueEmployeeSelect.required = !isFull;
      if (issueEmployeeReq) issueEmployeeReq.classList.toggle("hidden", isFull);
    });
  }

  setupSNPreview("issue-sn", "issue-preview", "issue-submit-btn", (eq) => {
    const chkTT = document.getElementById("issue-track-trace");
    if (chkTT) chkTT.checked = Boolean(eq && eq.in_track_trace);
  });

  const formIssue = document.getElementById("form-issue");
  if (formIssue) {
    formIssue.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById("issue-submit-btn");
      setButtonLoading(submitBtn, true);

      try {
        const sn = document.getElementById("issue-sn").value.trim();
        const transferType = document.getElementById("issue-transfer-type").value;
        const employeeId = document.getElementById("issue-employee").value;
        const datetime = document.getElementById("issue-datetime").value;
        const inTrackTrace = document.getElementById("issue-track-trace").checked;
        const notes = document.getElementById("issue-notes").value.trim();

        await window.db.performIssue({
          serial_number: sn,
          transfer_type: transferType,
          employee_id: employeeId || null,
          datetime: datetime,
          in_track_trace: inTrackTrace,
          notes: notes
        });

        showToast(
          transferType === "Полная передача"
            ? `Полная передача ${sn} оформлена!`
            : `Оборудование ${sn} выдано сотруднику!`,
          "success"
        );
        formIssue.reset();
        if (issueEmployeeSelect) issueEmployeeSelect.required = true;
        if (issueEmployeeReq) issueEmployeeReq.classList.remove("hidden");
        setTodayDates();
        resetPreview("issue-preview", "issue-submit-btn");
        refreshFormDropdowns();
        renderDashboard();
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }

  // Форма 3: Установка
  setupSNPreview("install-sn", "install-preview", "install-submit-btn", (eq) => {
    const chkName = document.getElementById("install-has-name");
    const chkImei = document.getElementById("install-has-imei");
    const enrichBox = document.getElementById("install-enrich-box");
    if (chkName) chkName.checked = true;
    if (chkImei) chkImei.checked = Boolean(eq && eq.imei);
    if (enrichBox) enrichBox.classList.add("hidden");
  });

  const orderInput = document.getElementById("install-order");
  const orderHint = document.getElementById("install-order-hint");
  if (orderInput && orderHint) {
    orderInput.addEventListener("input", () => {
      const val = orderInput.value.trim();
      if (!val) {
        orderInput.classList.remove("input-invalid");
        orderHint.innerText = "8 цифр, без 0 в начале";
        orderHint.className = "text-[11px] text-slate-400 mt-1 block";
      } else if (/^[1-9]\d{7}$/.test(val)) {
        orderInput.classList.remove("input-invalid");
        orderHint.innerText = "✓ Корректный 8-значный номер заказа";
        orderHint.className = "text-[11px] text-emerald-600 font-medium mt-1 block";
      } else {
        orderInput.classList.add("input-invalid");
        orderHint.innerText = "✕ Ровно 8 цифр, без нуля в начале";
        orderHint.className = "text-[11px] text-rose-600 font-medium mt-1 block";
      }
    });
  }

  const accInput = document.getElementById("install-account");
  const accHint = document.getElementById("install-account-hint");
  if (accInput && accHint) {
    accInput.addEventListener("input", () => {
      const val = accInput.value.trim();
      if (val.length > 0) {
        accInput.classList.remove("input-invalid");
        accHint.innerText = "✓ Лицевой счет заполнен";
        accHint.className = "text-[11px] text-emerald-600 font-medium mt-1 block";
      } else {
        accInput.classList.add("input-invalid");
        accHint.innerText = "✕ Лицевой счет не должен быть пустым!";
        accHint.className = "text-[11px] text-rose-600 font-medium mt-1 block";
      }
    });
  }

  const chkInstallName = document.getElementById("install-has-name");
  const chkInstallImei = document.getElementById("install-has-imei");
  [chkInstallName, chkInstallImei].forEach(chk => {
    if (chk) {
      chk.addEventListener("change", () => {
        const enrichBox = document.getElementById("install-enrich-box");
        if (!chkInstallName.checked || !chkInstallImei.checked) {
          enrichBox.classList.remove("hidden");
        } else {
          enrichBox.classList.add("hidden");
        }
      });
    }
  });

  const formInstall = document.getElementById("form-install");
  if (formInstall) {
    formInstall.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById("install-submit-btn");
      setButtonLoading(submitBtn, true);

      try {
        const sn = document.getElementById("install-sn").value.trim();
        const datetime = document.getElementById("install-datetime").value;
        const account = document.getElementById("install-account").value.trim();
        const order = document.getElementById("install-order").value.trim();
        const employeeId = document.getElementById("install-employee").value;
        const hasName = document.getElementById("install-has-name").checked;
        const hasImei = document.getElementById("install-has-imei").checked;
        const enrichTypeId = document.getElementById("install-enrich-type").value;
        const enrichImei = document.getElementById("install-enrich-imei").value.trim();
        const notes = document.getElementById("install-notes").value.trim();

        await window.db.performInstall({
          serial_number: sn,
          datetime: datetime,
          account_number: account,
          order_number: order,
          employee_id: employeeId,
          has_name: hasName,
          has_imei: hasImei,
          enrich_type_id: enrichTypeId || null,
          enrich_imei: enrichImei || null,
          notes: notes
        });

        showToast(`Установка ${sn} на л/с ${account} зафиксирована!`, "success");
        formInstall.reset();
        setTodayDates();
        resetPreview("install-preview", "install-submit-btn");
        refreshFormDropdowns();
        renderDashboard();
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }

  // Форма 4: Возврат
  setupSNPreview("return-sn", "return-preview", "return-submit-btn", (eq) => {
    if (eq && eq.current_account_number) {
      document.getElementById("return-account").value = eq.current_account_number;
    }
    if (eq && eq.current_order_number) {
      document.getElementById("return-order").value = eq.current_order_number;
    }
  });

  const formReturn = document.getElementById("form-return");
  if (formReturn) {
    formReturn.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById("return-submit-btn");
      setButtonLoading(submitBtn, true);

      try {
        const sn = document.getElementById("return-sn").value.trim();
        const processType = document.getElementById("return-process-type").value;
        const datetime = document.getElementById("return-datetime").value;
        const employeeId = document.getElementById("return-employee").value;
        const account = document.getElementById("return-account").value.trim();
        const order = document.getElementById("return-order").value.trim();
        const warehouseName = document.getElementById("return-warehouse").value.trim() || "Основной склад";
        const notes = document.getElementById("return-notes").value.trim();

        await window.db.performReturnOrWriteOff({
          serial_number: sn,
          process_type: processType,
          datetime: datetime,
          employee_id: employeeId,
          account_number: account,
          order_number: order,
          warehouse_name: warehouseName,
          notes: notes
        });

        showToast(`Операция «${processType}» для ${sn} проведена!`, "success");
        const printBanner = document.getElementById("return-print-banner");
        const printSnEl = document.getElementById("return-print-sn");
        const printBtn = document.getElementById("btn-print-returned-label");
        if (printBanner && printSnEl && printBtn) {
          printSnEl.textContent = sn;
          printBtn.onclick = () => openPrintLabelsModal([sn]);
          printBanner.classList.remove("hidden");
        }
        formReturn.reset();
        document.getElementById("return-warehouse").value = warehouseName;
        setTodayDates();
        resetPreview("return-preview", "return-submit-btn");
        refreshFormDropdowns();
        renderDashboard();
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }
}

function refreshFormDropdowns() {
  const types = window.db.getEquipmentTypes();
  const activeEmployees = window.db.getEmployees(false);
  const statuses = window.db.getStatuses();
  const allEquipment = window.db.getEquipmentWithDetails();

  const typeSelects = ["inflow-type", "install-enrich-type", "filter-warehouse-type"];
  typeSelects.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const currentVal = el.value;
    const isFilter = id.startsWith("filter-");
    
    let html = isFilter ? '<option value="">Все наименования</option>' : '<option value="">-- Выберите наименование --</option>';
    html += types.map(t => `<option value="${t.id}">${t.name}</option>`).join("");
    el.innerHTML = html;
    if (currentVal) el.value = currentVal;
  });

  const empSelects = ["issue-employee", "install-employee", "return-employee", "filter-warehouse-employee"];
  empSelects.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const currentVal = el.value;
    const isFilter = id.startsWith("filter-");

    let html = isFilter ? '<option value="">Все сотрудники</option>' : '<option value="">-- Выберите сотрудника --</option>';
    html += activeEmployees.map(e => `<option value="${e.id}">${e.full_name}</option>`).join("");
    el.innerHTML = html;
    if (currentVal) el.value = currentVal;
  });

  const statusSelects = ["inflow-status", "filter-warehouse-status"];
  statusSelects.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const currentVal = el.value;
    const isFilter = id.startsWith("filter-");

    let html = isFilter ? '<option value="">Все статусы</option><option value="__search_dz__">Поиск / ДЗ</option>' : '';
    html += statuses.map(s => `<option value="${s.id}">${s.name}</option>`).join("");
    el.innerHTML = html;
    if (currentVal) el.value = currentVal;
  });

  // Уникальные номера актов для фильтра Склада
  const docFilter = document.getElementById("filter-warehouse-doc");
  if (docFilter) {
    const currentDoc = docFilter.value;
    const docs = Array.from(new Set(allEquipment.map(eq => (eq.receipt_doc_number || "").trim()).filter(Boolean))).sort();
    docFilter.innerHTML = '<option value="">Все акты</option>' + docs.map(d => `<option value="${escapeAttr(d)}">${d}</option>`).join("");
    if (currentDoc) docFilter.value = currentDoc;
  }

  const datalistIds = ["datalist-all-sn"];
  datalistIds.forEach(id => {
    const dl = document.getElementById(id);
    if (!dl) return;
    dl.innerHTML = allEquipment.map(eq => {
      return `<option value="${eq.serial_number}">${eq.type_name} | ${eq.status_name} ${eq.employee_name !== '—' ? `(${eq.employee_name})` : ''}</option>`;
    }).join("");
  });

  const whDatalist = document.getElementById("datalist-warehouses");
  if (whDatalist) {
    const whSet = new Set(["Основной склад"]);
    allEquipment.forEach(eq => {
      if (eq.warehouse_name && eq.warehouse_name.trim()) {
        whSet.add(eq.warehouse_name.trim());
      }
    });
    whDatalist.innerHTML = Array.from(whSet).map(w => `<option value="${w}"></option>`).join("");
  }

  syncInflowSubscriberFields();
}

function setupSNPreview(inputId, previewBoxId, submitBtnId, onFoundCallback) {
  const input = document.getElementById(inputId);
  const previewBox = document.getElementById(previewBoxId);
  const submitBtn = document.getElementById(submitBtnId);
  if (!input || !previewBox) return;

  const update = () => {
    const sn = input.value.trim();
    if (!sn) {
      resetPreview(previewBoxId, submitBtnId);
      return;
    }

    const eq = window.db.getEquipmentWithDetails().find(
      e => e.serial_number.toLowerCase() === sn.toLowerCase() || (e.imei && e.imei.trim().toLowerCase() === sn.toLowerCase())
    );
    if (eq) {
      previewBox.classList.add("has-data");
      previewBox.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-sm space-y-3 w-full">
          
          <div class="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div class="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <i data-lucide="check-circle-2" class="w-4 h-4 text-emerald-600 shrink-0"></i>
              <span>Оборудование найдено</span>
            </div>
            <span class="status-badge shrink-0" style="background-color: ${eq.status_bg}; color: ${eq.status_text};">
              <span class="status-dot" style="background-color: ${eq.status_color};"></span>
              ${eq.status_name}
            </span>
          </div>

          <div class="space-y-2 text-xs">
            <div class="bg-slate-50 p-2.5 rounded-xl border border-slate-100 space-y-0.5">
              <div class="text-[10px] text-slate-400 font-medium">Наименование модели:</div>
              <div class="font-bold text-slate-900 text-xs sm:text-sm leading-snug">${eq.type_name}</div>
            </div>

            <div class="grid grid-cols-2 gap-2 pt-0.5">
              <div class="bg-slate-50 p-2 rounded-xl border border-slate-100">
                <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">SN</div>
                <div class="font-mono font-bold text-indigo-600 text-xs truncate" title="${eq.serial_number}">${eq.serial_number}</div>
              </div>

              <div class="bg-slate-50 p-2 rounded-xl border border-slate-100">
                <div class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">IMEI</div>
                <div class="font-mono text-slate-700 text-xs truncate" title="${eq.imei || '—'}">${eq.imei || '—'}</div>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2 text-[11px]">
              <div class="p-1.5">
                <span class="text-slate-400 block text-[10px]">Склад / Держатель:</span>
                <span class="font-medium text-slate-800 block truncate">${eq.employee_name !== '—' ? eq.employee_name : (eq.warehouse_name || '—')}</span>
              </div>

              <div class="p-1.5">
                <span class="text-slate-400 block text-[10px]">Лицевой счет:</span>
                <span class="font-mono text-slate-700 block truncate">${eq.current_account_number || '—'}</span>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 text-[10px]">
              ${eq.operator ? `<span class="px-2 py-0.5 rounded-full font-semibold bg-sky-100 text-sky-800">${eq.operator}</span>` : ''}
              <span class="px-2 py-0.5 rounded-full font-semibold ${eq.in_track_trace ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}">
                Track &amp; Trace: ${eq.in_track_trace ? 'Да' : 'Нет'}
              </span>
              ${eq.receipt_doc_number ? `<span class="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-medium">Акт: ${eq.receipt_doc_number}${eq.receipt_doc_date ? ` от ${eq.receipt_doc_date}` : ''}</span>` : ''}
            </div>
            ${eq.comments ? `<div class="text-[11px] text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-100 truncate" title="${eq.comments}">💬 ${eq.comments}</div>` : ''}
          </div>

        </div>
      `;
      if (submitBtn) submitBtn.disabled = false;
      if (onFoundCallback) onFoundCallback(eq);
      initIcons();
    } else {
      previewBox.classList.remove("has-data");
      previewBox.innerHTML = `
        <div class="w-full bg-rose-50/70 border border-rose-200 rounded-2xl p-4 text-center space-y-1">
          <div class="flex items-center justify-center gap-1.5 text-xs text-rose-600 font-bold">
            <i data-lucide="alert-circle" class="w-4 h-4 shrink-0"></i> Оборудование не найдено
          </div>
          <p class="text-[11px] text-rose-500">Проверьте правильность серийного номера</p>
        </div>
      `;
      if (submitBtn) submitBtn.disabled = true;
      initIcons();
    }
  };

  input.addEventListener("input", update);
  input.addEventListener("change", update);
}

function resetPreview(previewBoxId, submitBtnId) {
  const previewBox = document.getElementById(previewBoxId);
  const submitBtn = document.getElementById(submitBtnId);
  if (previewBox) {
    previewBox.classList.remove("has-data");
    previewBox.innerHTML = `
      <div class="w-full bg-slate-50 border border-dashed border-slate-200 rounded-2xl p-5 text-center text-slate-400 flex flex-col items-center justify-center gap-1.5">
        <i data-lucide="scan-barcode" class="w-5 h-5 text-slate-400"></i>
        <span class="text-xs">Введите SN для предпросмотра</span>
      </div>
    `;
    initIcons();
  }
  if (submitBtn) submitBtn.disabled = false;
}

// ----------------------------------------------------------------------------
// 4. Склад (Фильтры, Сортировка, Оператор, Пагинация, Быстрая Установка)
// ----------------------------------------------------------------------------
function initWarehouse() {
  const filterIds = [
    "search-warehouse",
    "filter-warehouse-status",
    "filter-warehouse-type",
    "filter-warehouse-employee",
    "filter-warehouse-doc",
    "sort-warehouse",
    "warehouse-page-size"
  ];

  filterIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("input", () => { warehouseCurrentPage = 1; renderWarehouse(); });
      el.addEventListener("change", () => { warehouseCurrentPage = 1; renderWarehouse(); });
    }
  });

  const btnPrev = document.getElementById("warehouse-page-prev");
  const btnNext = document.getElementById("warehouse-page-next");
  if (btnPrev) btnPrev.addEventListener("click", () => { if (warehouseCurrentPage > 1) { warehouseCurrentPage--; renderWarehouse(); } });
  if (btnNext) btnNext.addEventListener("click", () => { warehouseCurrentPage++; renderWarehouse(); });

  const exportBtn = document.getElementById("btn-export-warehouse-csv");
  if (exportBtn) {
    exportBtn.addEventListener("click", () => {
      window.db.exportCSV("equipment");
      showToast("Выгрузка реестра склада в CSV началась", "info");
    });
  }

  renderWarehouse();
}

function startInstallFromWarehouse(sn) {
  const eq = window.db.getEquipmentBySN(sn);
  if (!eq) {
    showToast(`Оборудование ${sn} не найдено`, "error");
    return;
  }

  switchMainTab("tab-operations");
  switchOperationSubtab("form-install-container");

  const snInput = document.getElementById("install-sn");
  const empSelect = document.getElementById("install-employee");
  const accInput = document.getElementById("install-account");
  const ordInput = document.getElementById("install-order");

  if (snInput) {
    snInput.value = eq.serial_number;
    snInput.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (empSelect && eq.current_employee_id) {
    empSelect.value = String(eq.current_employee_id);
  }
  if (accInput && eq.current_account_number) {
    accInput.value = eq.current_account_number;
    accInput.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (ordInput && eq.current_order_number) {
    ordInput.value = eq.current_order_number;
    ordInput.dispatchEvent(new Event("input", { bubbles: true }));
  }

  showToast(`Форма установки предзаполнена для ${eq.serial_number}`, "info");
}

async function changeEquipmentOperator(sn, newOp, selectEl) {
  if (!window.db.isEditorMode()) return;
  if (selectEl) selectEl.disabled = true;
  try {
    await window.db.updateEquipmentOperator(sn, newOp);
    showToast(`Оператор для ${sn} обновлён`, "success");
    renderWarehouse();
  } catch (err) {
    showToast(err.message, "error");
    renderWarehouse();
  }
}

function renderOperatorBadge(op) {
  if (op === "Altel") {
    return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-fuchsia-100 text-fuchsia-800">Altel</span>`;
  }
  if (op === "Kcell") {
    return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800">Kcell</span>`;
  }
  return `<span class="text-slate-300 text-xs">—</span>`;
}

function renderWarehouse() {
  const tableBody = document.getElementById("warehouse-table-body");
  const cardsContainer = document.getElementById("warehouse-cards-mobile");
  const countBadge = document.getElementById("warehouse-count-badge");

  const query = (document.getElementById("search-warehouse")?.value || "").toLowerCase().trim();
  const statusFilter = document.getElementById("filter-warehouse-status")?.value || "";
  const typeFilter = document.getElementById("filter-warehouse-type")?.value || "";
  const employeeFilter = document.getElementById("filter-warehouse-employee")?.value || "";
  const docFilter = document.getElementById("filter-warehouse-doc")?.value || "";
  const sortMode = document.getElementById("sort-warehouse")?.value || "newest";
  const pageSize = Math.min(100, Number(document.getElementById("warehouse-page-size")?.value) || 50);

  let list = window.db.getEquipmentWithDetails();
  const hiddenTransferredCount = list.filter(item => (item.status_name || "").toLowerCase() === "полная передача").length;

  if (!query && !statusFilter) {
    list = list.filter(item => (item.status_name || "").toLowerCase() !== "полная передача");
  }

  if (query) {
    list = list.filter(item => {
      return (
        item.serial_number.toLowerCase().includes(query) ||
        (item.imei && item.imei.toLowerCase().includes(query)) ||
        (item.type_name && item.type_name.toLowerCase().includes(query)) ||
        (item.operator && item.operator.toLowerCase().includes(query)) ||
        (item.warehouse_name && item.warehouse_name.toLowerCase().includes(query)) ||
        (item.receipt_doc_number && item.receipt_doc_number.toLowerCase().includes(query)) ||
        (item.receipt_doc_date && item.receipt_doc_date.toLowerCase().includes(query)) ||
        (item.comments && item.comments.toLowerCase().includes(query)) ||
        (item.current_account_number && item.current_account_number.toLowerCase().includes(query)) ||
        (item.current_order_number && item.current_order_number.toLowerCase().includes(query)) ||
        (item.employee_name && item.employee_name.toLowerCase().includes(query))
      );
    });
  }

  if (statusFilter === "__search_dz__") {
    list = list.filter(item => {
      const s = (item.status_name || "").toLowerCase();
      return s === "к поиску" || s === "дз";
    });
  } else if (statusFilter) {
    list = list.filter(item => Number(item.status_id) === Number(statusFilter));
  }

  if (typeFilter) {
    list = list.filter(item => Number(item.equipment_type_id) === Number(typeFilter));
  }
  if (employeeFilter) {
    list = list.filter(item => Number(item.current_employee_id) === Number(employeeFilter));
  }
  if (docFilter) {
    list = list.filter(item => (item.receipt_doc_number || "").trim() === docFilter);
  }

  if (sortMode === "newest") {
    list.sort((a, b) => {
      const dCmp = String(b.received_date || "").localeCompare(String(a.received_date || ""));
      if (dCmp !== 0) return dCmp;
      return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
    });
  }

  const totalItems = list.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (warehouseCurrentPage > totalPages) warehouseCurrentPage = totalPages;
  if (warehouseCurrentPage < 1) warehouseCurrentPage = 1;

  const startIdx = (warehouseCurrentPage - 1) * pageSize;
  const endIdx = Math.min(totalItems, startIdx + pageSize);
  const pageList = list.slice(startIdx, endIdx);

  if (countBadge) {
    countBadge.innerText = !query && !statusFilter && hiddenTransferredCount > 0
      ? `${totalItems} шт. (+${hiddenTransferredCount} в полной передаче — через поиск)`
      : `${totalItems} шт.`;
  }

  // Обновляем панель пагинации
  const pageInfo = document.getElementById("warehouse-page-info");
  const btnPrev = document.getElementById("warehouse-page-prev");
  const btnNext = document.getElementById("warehouse-page-next");
  const pageNums = document.getElementById("warehouse-page-numbers");

  if (pageInfo) {
    pageInfo.textContent = totalItems === 0 ? "Показано 0–0 из 0" : `Показано ${startIdx + 1}–${endIdx} из ${totalItems}`;
  }
  if (btnPrev) btnPrev.disabled = warehouseCurrentPage <= 1;
  if (btnNext) btnNext.disabled = warehouseCurrentPage >= totalPages;
  if (pageNums) {
    let numsHtml = "";
    const maxButtons = 5;
    let pStart = Math.max(1, warehouseCurrentPage - 2);
    let pEnd = Math.min(totalPages, pStart + maxButtons - 1);
    if (pEnd - pStart + 1 < maxButtons) pStart = Math.max(1, pEnd - maxButtons + 1);
    for (let p = pStart; p <= pEnd; p++) {
      const activeCls = p === warehouseCurrentPage
        ? "bg-indigo-600 text-white border-indigo-600"
        : "border-slate-200 hover:bg-slate-100 text-slate-700";
      numsHtml += `<button type="button" onclick="goWarehousePage(${p})" class="px-2.5 py-1 rounded-lg border text-xs font-semibold transition ${activeCls}">${p}</button>`;
    }
    pageNums.innerHTML = numsHtml;
  }

  // 1. МОБИЛЬНЫЕ КАРТОЧКИ
  if (cardsContainer) {
    if (pageList.length === 0) {
      cardsContainer.innerHTML = `<div class="bg-white rounded-2xl p-6 text-center text-slate-400 text-xs border border-slate-200">Оборудование не найдено</div>`;
    } else {
      cardsContainer.innerHTML = pageList.map(item => {
        const isIssuedToEmp = (item.status_name || "").toLowerCase() === "выдано сотруднику";
        return `
          <div class="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-xs space-y-2.5">
            <div class="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <button type="button" onclick="openEquipmentHistoryModal('${escapeAttr(item.serial_number)}')" class="font-mono font-bold text-sm text-indigo-600 hover:underline truncate text-left">${item.serial_number}</button>
              <span class="status-badge shrink-0" style="background-color: ${item.status_bg}; color: ${item.status_text};" onclick="openEquipmentHistoryModal('${escapeAttr(item.serial_number)}', true)">
                <span class="status-dot" style="background-color: ${item.status_color};"></span>
                ${item.status_name}
              </span>
            </div>

            <div class="flex items-center justify-between gap-2">
              <div class="text-xs font-semibold text-slate-800 leading-snug">${item.type_name}</div>
              <div class="shrink-0">${renderOperatorBadge(item.operator)}</div>
            </div>

            <div class="grid grid-cols-2 gap-2 text-[11px] bg-slate-50 p-2.5 rounded-xl border border-slate-100">
              <div><span class="text-slate-400">IMEI:</span> <b class="font-mono text-slate-700">${item.imei || '—'}</b></div>
              <div><span class="text-slate-400">Приход:</span> <span class="text-slate-600">${item.received_date}</span></div>
              <div class="col-span-2"><span class="text-slate-400">Склад / Локация:</span> <b class="text-slate-800">${item.employee_name !== '—' ? item.employee_name : (item.warehouse_name || '—')}</b></div>
              <div class="col-span-2 flex flex-wrap gap-1.5 items-center">
                <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${item.in_track_trace ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200/70 text-slate-600'}">Track &amp; Trace: ${item.in_track_trace ? 'Да' : 'Нет'}</span>
                ${item.receipt_doc_number ? `<span class="text-[10px] text-indigo-700 font-medium">Акт: ${item.receipt_doc_number}${item.receipt_doc_date ? ` от ${item.receipt_doc_date}` : ''}</span>` : ''}
              </div>
              ${item.current_account_number || item.current_order_number ? `
                <div class="col-span-2 text-indigo-700 font-mono">
                  <span class="text-slate-400">Л/С:</span> ${item.current_account_number || '—'} ${item.current_order_number ? `(зак. ${item.current_order_number})` : ''}
                </div>
              ` : ''}
              ${item.comments ? `<div class="col-span-2 text-slate-600 italic">${item.comments}</div>` : ''}
            </div>

            <div class="flex items-center justify-between gap-2 pt-1 text-xs flex-wrap">
              <button onclick="openEquipmentHistoryModal('${escapeAttr(item.serial_number)}', true)" class="text-indigo-600 hover:text-indigo-800 font-semibold flex items-center gap-1">
                <i data-lucide="history" class="w-3.5 h-3.5"></i> История
              </button>
              <div class="flex items-center gap-3">
                ${isIssuedToEmp ? `
                  <button onclick="startInstallFromWarehouse('${item.serial_number}')" class="editor-only text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1">
                    <i data-lucide="check-square" class="w-3.5 h-3.5"></i> Оформить установку
                  </button>
                ` : ''}
                <button onclick="deleteEquipmentPrompt('${item.serial_number}')" class="admin-only text-rose-500 hover:text-rose-700 flex items-center gap-1 font-medium">
                  <i data-lucide="trash-2" class="w-3.5 h-3.5"></i> Удалить
                </button>
              </div>
            </div>
          </div>
        `;
      }).join("");
    }
  }

  // 2. ДЕСКТОПНАЯ ТАБЛИЦА
  if (tableBody) {
    if (pageList.length === 0) {
      tableBody.innerHTML = `<tr><td colspan="9" class="px-4 py-8 text-center text-gray-400 text-sm">По вашему запросу оборудование не найдено</td></tr>`;
    } else {
      tableBody.innerHTML = pageList.map(item => {
        const isIssuedToEmp = (item.status_name || "").toLowerCase() === "выдано сотруднику";
        const locationLabel = item.employee_name !== '—'
          ? `<span class="font-medium text-gray-800">${item.employee_name}</span>`
          : (item.warehouse_name ? `<span class="text-emerald-700 font-medium">${item.warehouse_name}</span>` : '<span class="text-gray-400">—</span>');
        return `
          <tr class="hover:bg-slate-50 transition border-b border-gray-100 last:border-0 group">
            <td class="px-3 py-3">
              <button type="button" onclick="openEquipmentHistoryModal('${escapeAttr(item.serial_number)}')" class="font-mono font-bold text-xs text-indigo-600 hover:underline text-left">${item.serial_number}</button>
              <div class="font-mono text-[11px] text-gray-400 mt-0.5">${item.imei || '—'}</div>
            </td>
            <td class="px-3 py-3 text-xs font-medium text-gray-800">
              ${item.type_name}
            </td>
            <td class="px-3 py-3 text-xs">
              ${renderOperatorBadge(item.operator)}
            </td>
            <td class="px-3 py-3 text-xs">
              <div class="flex flex-col items-start gap-1">
                <span class="status-badge cursor-pointer hover:opacity-85" style="background-color: ${item.status_bg}; color: ${item.status_text};" onclick="openEquipmentHistoryModal('${escapeAttr(item.serial_number)}', true)" title="Кликните для просмотра истории">
                  <span class="status-dot" style="background-color: ${item.status_color};"></span>
                  ${item.status_name}
                </span>
                <span class="text-[10px] px-1.5 py-0.5 rounded font-semibold ${item.in_track_trace ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70' : 'bg-slate-100 text-slate-400'}">
                  T&amp;T: ${item.in_track_trace ? 'Да' : 'Нет'}
                </span>
              </div>
            </td>
            <td class="px-3 py-3 text-xs text-gray-600">
              ${locationLabel}
            </td>
            <td class="px-3 py-3 text-xs text-gray-600">
              ${item.current_account_number ? `<span class="bg-blue-50 text-blue-700 px-2 py-0.5 rounded font-mono font-medium">${item.current_account_number}</span>` : ''}
              ${item.current_order_number ? `<span class="text-gray-400 block text-[11px] mt-0.5">зак. ${item.current_order_number}</span>` : ''}
              ${!item.current_account_number && !item.current_order_number ? '<span class="text-gray-300">—</span>' : ''}
            </td>
            <td class="px-3 py-3 text-xs text-slate-600 max-w-[180px]">
              ${item.comments ? `<span class="line-clamp-2" title="${item.comments}">${item.comments}</span>` : '<span class="text-gray-300">—</span>'}
            </td>
            <td class="px-3 py-3 text-xs text-gray-400 whitespace-nowrap">
              <div>${item.received_date}</div>
              ${item.receipt_doc_number ? `<div class="text-[11px] text-indigo-600 font-medium mt-0.5">${item.receipt_doc_number}${item.receipt_doc_date ? ` (${item.receipt_doc_date})` : ''}</div>` : ''}
            </td>
            <td class="px-3 py-3 text-xs text-right space-x-1 whitespace-nowrap">
              ${isIssuedToEmp ? `
                <button onclick="startInstallFromWarehouse('${item.serial_number}')" class="editor-only p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition" title="Оформить установку">
                  <i data-lucide="check-square" class="w-4 h-4"></i>
                </button>
              ` : ''}
              <button onclick="openEquipmentHistoryModal('${escapeAttr(item.serial_number)}', true)" class="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg hover:bg-indigo-50 transition" title="История перемещений">
                <i data-lucide="history" class="w-4 h-4"></i>
              </button>
              <button onclick="deleteEquipmentPrompt('${item.serial_number}')" class="admin-only p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition" title="Удалить из базы">
                <i data-lucide="trash-2" class="w-4 h-4 text-rose-500"></i>
              </button>
            </td>
          </tr>
        `;
      }).join("");
    }
  }

  initIcons();
}

function goWarehousePage(p) {
  warehouseCurrentPage = p;
  renderWarehouse();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function deleteEquipmentPrompt(sn) {
  if (confirm(`Вы действительно хотите удалить оборудование ${sn} из базы данных?`)) {
    try {
      await window.db.deleteEquipment(sn);
      showToast(`Оборудование ${sn} удалено`, "info");
      renderWarehouse();
      renderDashboard();
    } catch (e) {
      showToast(e.message, "error");
    }
  }
}

// ----------------------------------------------------------------------------
// 5. Передвижения (Фиксированная ширина без скролла на ПК + Кем проведено)
// ----------------------------------------------------------------------------
function initMovements() {
  const searchInput = document.getElementById("search-movements");
  const filterProcess = document.getElementById("filter-movements-process");

  [searchInput, filterProcess].forEach(el => {
    if (el) {
      el.addEventListener("input", renderMovements);
      el.addEventListener("change", renderMovements);
    }
  });

  const exportBtn = document.getElementById("btn-export-movements-csv");
  if (exportBtn) {
    exportBtn.addEventListener("click", () => {
      window.db.exportCSV("movements");
      showToast("Выгрузка архива перемещений в CSV началась", "info");
    });
  }

  renderMovements();
}

function renderMovements() {
  const tableBody = document.getElementById("movements-table-body");
  const cardsContainer = document.getElementById("movements-cards-mobile");
  const countBadge = document.getElementById("movements-count-badge");

  const query = (document.getElementById("search-movements")?.value || "").toLowerCase().trim();
  const processFilter = document.getElementById("filter-movements-process")?.value;

  let list = window.db.getMovementsWithDetails();

  if (query) {
    list = list.filter(m => {
      return (
        m.equipment_sn.toLowerCase().includes(query) ||
        (m.type_name && m.type_name.toLowerCase().includes(query)) ||
        (m.from_location && m.from_location.toLowerCase().includes(query)) ||
        (m.to_location && m.to_location.toLowerCase().includes(query)) ||
        (m.employee_name && m.employee_name.toLowerCase().includes(query)) ||
        (m.created_by && m.created_by.toLowerCase().includes(query)) ||
        (m.account_number && m.account_number.toLowerCase().includes(query)) ||
        (m.order_number && m.order_number.toLowerCase().includes(query)) ||
        (m.notes && m.notes.toLowerCase().includes(query))
      );
    });
  }

  if (processFilter) {
    list = list.filter(m => m.process_type === processFilter);
  }

  if (countBadge) countBadge.innerText = `${list.length}`;

  // 1. МОБИЛЬНЫЕ КАРТОЧКИ
  if (cardsContainer) {
    if (list.length === 0) {
      cardsContainer.innerHTML = `<div class="bg-white rounded-2xl p-6 text-center text-slate-400 text-xs border border-slate-200">Записи перемещений не найдены</div>`;
    } else {
      cardsContainer.innerHTML = list.map(m => {
        return `
          <div class="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-xs space-y-2.5">
            <div class="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <div class="flex items-center gap-1.5">
                <span class="text-xs font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-200">${m.process_type}</span>
                <span class="font-mono font-bold text-xs text-indigo-600">${m.equipment_sn}</span>
              </div>
              <button onclick="toggleMovementProcessedState(${m.id})" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer transition ${m.is_processed ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
                <i data-lucide="${m.is_processed ? 'check-circle' : 'clock'}" class="w-3 h-3"></i>
                ${m.is_processed ? 'Отработано' : 'В работе'}
              </button>
            </div>

            <div class="text-xs font-semibold text-slate-800">${m.type_name}</div>

            <div class="text-[11px] text-slate-500 space-y-1 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
              ${m.from_location || m.to_location ? `
                <div class="text-slate-700 font-medium pb-1 border-b border-slate-200/60">
                  <span class="text-slate-400">Маршрут:</span> ${m.from_location || '—'} &rarr; <b>${m.to_location || '—'}</b>
                </div>
              ` : ''}
              <div class="flex justify-between">
                <span>Дата/время:</span>
                <span class="font-mono text-slate-700">${m.movement_datetime}</span>
              </div>
              <div class="flex justify-between">
                <span>Сотрудник:</span>
                <span class="font-semibold text-slate-800">${m.employee_name}</span>
              </div>
              <div class="flex justify-between">
                <span>Кем проведено:</span>
                <span class="font-semibold text-indigo-600">${m.created_by || '—'}</span>
              </div>
              ${m.account_number || m.order_number ? `
                <div class="flex justify-between text-indigo-700 font-mono">
                  <span>Л/С / Заказ:</span>
                  <span>${m.account_number || ''} ${m.order_number ? `(зак. ${m.order_number})` : ''}</span>
                </div>
              ` : ''}
            </div>

            ${m.notes ? `
              <div class="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-xl border border-slate-200/70 leading-relaxed">
                <span class="text-slate-400 block text-[10px] uppercase font-semibold mb-0.5">Примечание:</span>
                ${m.notes}
              </div>
            ` : ''}
          </div>
        `;
      }).join("");
    }
  }

  // 2. ДЕСКТОПНАЯ ТАБЛИЦА (table-fixed, без горизонтального скролла)
  if (tableBody) {
    if (list.length === 0) {
      tableBody.innerHTML = `<tr><td colspan="10" class="px-4 py-8 text-center text-gray-400 text-sm">Записи перемещений не найдены</td></tr>`;
    } else {
      tableBody.innerHTML = list.map(m => {
        return `
          <tr class="hover:bg-slate-50 transition border-b border-gray-100 last:border-0 align-top">
            <td class="px-2 py-2 font-mono text-[11px] text-gray-400 break-words">#${m.id}</td>
            <td class="px-2 py-2 break-words">
              <div class="font-mono font-bold text-xs text-indigo-600">${m.equipment_sn}</div>
              <div class="text-[11px] text-gray-700 leading-tight mt-0.5">${m.type_name}</div>
            </td>
            <td class="px-2 py-2 text-[11px] break-words">
              <span class="font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 inline-block">
                ${m.process_type}
              </span>
              ${m.in_track_trace ? `<span class="block mt-1 text-[10px] text-emerald-700 font-semibold">Track &amp; Trace</span>` : ''}
            </td>
            <td class="px-2 py-2 text-[11px] text-slate-700 break-words">
              ${m.from_location || m.to_location
                ? `<span class="text-slate-400">${m.from_location || '—'}</span> <span class="text-indigo-500 font-bold">&rarr;</span> <span class="font-semibold text-slate-800">${m.to_location || '—'}</span>`
                : '<span class="text-slate-300">—</span>'}
            </td>
            <td class="px-2 py-2 text-[11px] text-gray-500 break-words">${m.movement_datetime}</td>
            <td class="px-2 py-2 text-[11px] text-gray-700 break-words">${m.employee_name}</td>
            <td class="px-2 py-2 text-[11px] font-semibold text-indigo-700 break-words">${m.created_by || '—'}</td>
            <td class="px-2 py-2 text-[11px] font-mono text-gray-600 break-words">
              ${m.account_number ? `<span class="bg-blue-50 text-blue-700 px-1 py-0.5 rounded font-medium">${m.account_number}</span>` : ''}
              ${m.order_number ? `<span class="text-slate-500 block text-[10px] mt-0.5">${m.order_number}</span>` : ''}
              ${!m.account_number && !m.order_number ? '<span class="text-gray-300">—</span>' : ''}
            </td>
            <td class="px-2 py-2 text-[11px] text-center">
              <button onclick="toggleMovementProcessedState(${m.id})" class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium cursor-pointer transition ${m.is_processed ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-amber-100 text-amber-800 hover:bg-amber-200'}" title="Кликните для переключения статуса">
                <i data-lucide="${m.is_processed ? 'check-circle' : 'clock'}" class="w-3 h-3"></i>
                <span>${m.is_processed ? 'Ок' : 'В раб.'}</span>
              </button>
            </td>
            <td class="px-2 py-2 text-[11px] text-slate-700 break-words">
              ${m.notes ? `<span class="leading-snug">${m.notes}</span>` : '<span class="text-slate-300 italic">—</span>'}
            </td>
          </tr>
        `;
      }).join("");
    }
  }

  initIcons();
}

async function toggleMovementProcessedState(id) {
  if (!window.db.isEditorMode()) {
    showToast("Включите режим редактора для изменения статуса", "info");
    return;
  }
  try {
    const updated = await window.db.toggleMovementProcessed(id);
    showToast(`Запись #${id} теперь «${updated.is_processed ? 'Отработано' : 'В работе'}»`, "info");
    renderMovements();
  } catch (e) {
    showToast(e.message, "error");
  }
}

// ----------------------------------------------------------------------------
// 6. Настройки и Справочники
// ----------------------------------------------------------------------------
function initSettings() {
  const btnThemeLight = document.getElementById("btn-theme-light");
  const btnThemeDark = document.getElementById("btn-theme-dark");
  if (btnThemeLight) btnThemeLight.addEventListener("click", () => setUITheme("light"));
  if (btnThemeDark) btnThemeDark.addEventListener("click", () => setUITheme("dark"));

  const btnDensityNormal = document.getElementById("btn-density-normal");
  const btnDensityCompact = document.getElementById("btn-density-compact");
  if (btnDensityNormal) btnDensityNormal.addEventListener("click", () => setUIDensity("normal"));
  if (btnDensityCompact) btnDensityCompact.addEventListener("click", () => setUIDensity("compact"));

  const formEmp = document.getElementById("form-add-employee");
  if (formEmp) {
    formEmp.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const input = document.getElementById("new-employee-name");
        const name = input.value.trim();
        await window.db.addEmployee(name);
        showToast(`Сотрудник «${name}» добавлен!`, "success");
        input.value = "";
        renderSettings();
        refreshFormDropdowns();
        renderDashboard();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  const formType = document.getElementById("form-add-type");
  if (formType) {
    formType.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const input = document.getElementById("new-type-name");
        const name = input.value.trim();
        await window.db.addEquipmentType(name);
        showToast(`Наименование «${name}» добавлено!`, "success");
        input.value = "";
        renderSettings();
        refreshFormDropdowns();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  const formStatus = document.getElementById("form-add-status");
  if (formStatus) {
    formStatus.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const inputName = document.getElementById("new-status-name");
        const inputColor = document.getElementById("new-status-color");
        const name = inputName.value.trim();
        const color = inputColor ? inputColor.value : "#6366F1";
        await window.db.addStatus(name, color);
        showToast(`Статус «${name}» успешно создан!`, "success");
        inputName.value = "";
        renderSettings();
        refreshFormDropdowns();
        renderDashboard();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  const btnClearEmps = document.getElementById("btn-clear-all-employees");
  if (btnClearEmps) {
    btnClearEmps.addEventListener("click", async () => {
      if (confirm("Удалить всех сотрудников, за которыми сейчас НЕ закреплено оборудование?")) {
        const employees = window.db.getEmployees(true);
        let deleted = 0;
        for (const emp of employees) {
          try {
            await window.db.deleteEmployee(emp.id);
            deleted++;
          } catch (e) {}
        }
        showToast(`Удалено сотрудников: ${deleted}`, "info");
        renderSettings();
        refreshFormDropdowns();
        renderDashboard();
      }
    });
  }

  const btnBackup = document.getElementById("btn-backup-db-json");
  if (btnBackup) {
    btnBackup.addEventListener("click", () => {
      window.db.exportBackupJSON();
      showToast("Резервная копия скачана!", "success");
    });
  }

  const fileInput = document.getElementById("input-restore-db-file");
  if (fileInput) {
    fileInput.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (evt) => {
        const res = await window.db.importBackupJSON(evt.target.result);
        if (res.success) {
          showToast("База данных восстановлена!", "success");
          renderAllViews();
        } else {
          showToast("Ошибка: " + res.error, "error");
        }
      };
      reader.readAsText(file);
      fileInput.value = "";
    });
  }

  const btnMigrate = document.getElementById("btn-migrate-localstorage");
  if (btnMigrate) {
    btnMigrate.addEventListener("click", async () => {
      if (!confirm("Перенести все локальные записи из localStorage этого браузера в Supabase?")) return;
      try {
        const count = await window.db.migrateLocalStorageToSupabase();
        showToast(`Успешно перенесено записей в Supabase: ${count}`, "success");
        syncEditorModeUI();
        renderAllViews();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  renderSettings();
}

function renderSettings() {
  const empContainer = document.getElementById("settings-employees-list");
  if (empContainer) {
    const employees = window.db.getEmployees(true);
    const equipment = window.db.getEquipmentList();

    if (employees.length === 0) {
      empContainer.innerHTML = `<div class="p-4 text-center text-slate-400 text-xs italic bg-slate-50 rounded-xl border border-dashed border-slate-200">Сотрудники отсутствуют. Введите ФИО выше.</div>`;
    } else {
      empContainer.innerHTML = employees.map(emp => {
        const isArchived = emp.status === "archived";
        const heldCount = equipment.filter(e => Number(e.current_employee_id) === Number(emp.id)).length;
        
        return `
          <div class="flex items-center justify-between p-3 rounded-xl border ${isArchived ? 'bg-slate-50 border-slate-200 opacity-60' : 'bg-white border-slate-200 shadow-xs'} transition">
            <div class="flex items-center gap-2.5 min-w-0">
              <div class="w-8 h-8 rounded-full ${isArchived ? 'bg-slate-200 text-slate-500' : 'bg-indigo-100 text-indigo-700'} flex items-center justify-center font-bold text-xs shrink-0">
                ${emp.full_name.charAt(0)}
              </div>
              <div class="min-w-0">
                <p class="text-xs sm:text-sm font-semibold text-slate-800 truncate">${emp.full_name}</p>
                <div class="flex items-center gap-1.5 text-[10px] sm:text-[11px] text-slate-400">
                  <span class="${isArchived ? 'text-rose-600' : 'text-emerald-600'} font-medium">${isArchived ? 'В архиве' : 'Активен'}</span>
                  <span>&bull;</span>
                  <span>На руках: <b class="${heldCount > 0 ? 'text-amber-600' : 'text-slate-500'}">${heldCount} шт.</b></span>
                </div>
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button onclick="editEmployeePrompt(${emp.id})" class="admin-only px-2 py-1 text-xs font-medium rounded-lg text-slate-600 hover:bg-slate-100 border border-slate-200 transition" title="Редактировать">
                <i data-lucide="edit-3" class="w-3.5 h-3.5 inline"></i>
              </button>
              <button onclick="toggleEmployeeArchiveStatus(${emp.id})" class="editor-only px-2 py-1 text-xs font-medium rounded-lg border transition ${isArchived ? 'border-emerald-300 text-emerald-700 hover:bg-emerald-50' : 'border-slate-300 text-slate-600 hover:bg-slate-100'}">
                ${isArchived ? 'Восст.' : 'Архив'}
              </button>
              <button onclick="deleteEmployeePrompt(${emp.id})" class="admin-only p-1 text-rose-500 hover:bg-rose-50 rounded-lg transition" title="Удалить">
                <i data-lucide="trash-2" class="w-4 h-4"></i>
              </button>
            </div>
          </div>
        `;
      }).join("");
    }
  }

  const typeContainer = document.getElementById("settings-types-list");
  if (typeContainer) {
    const types = window.db.getEquipmentTypes();
    const equipment = window.db.getEquipmentList();

    if (types.length === 0) {
      typeContainer.innerHTML = `<div class="p-4 text-center text-slate-400 text-xs italic bg-slate-50 rounded-xl border border-dashed border-slate-200">Наименования ТМЦ отсутствуют.</div>`;
    } else {
      typeContainer.innerHTML = types.map(t => {
        const count = equipment.filter(e => Number(e.equipment_type_id) === Number(t.id)).length;
        return `
          <div class="flex items-center justify-between p-3 rounded-xl border border-slate-200 bg-white shadow-xs">
            <div class="flex items-center gap-2 min-w-0">
              <div class="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <i data-lucide="box" class="w-3.5 h-3.5"></i>
              </div>
              <span class="text-xs sm:text-sm font-semibold text-slate-800 truncate">${t.name}</span>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                ${count} шт.
              </span>
              <button onclick="editEquipmentTypePrompt(${t.id})" class="admin-only p-1 text-slate-400 hover:text-indigo-600 rounded-lg transition" title="Переименовать">
                <i data-lucide="edit-3" class="w-3.5 h-3.5"></i>
              </button>
              <button onclick="deleteEquipmentTypePrompt(${t.id})" class="admin-only p-1 text-slate-400 hover:text-rose-600 rounded-lg transition" title="Удалить">
                <i data-lucide="trash-2" class="w-3.5 h-3.5 text-rose-500"></i>
              </button>
            </div>
          </div>
        `;
      }).join("");
    }
  }

  const statusContainer = document.getElementById("settings-statuses-list");
  if (statusContainer) {
    const statuses = window.db.getStatuses();
    const equipment = window.db.getEquipmentList();
    statusContainer.innerHTML = statuses.map(s => {
      const count = equipment.filter(e => Number(e.status_id) === Number(s.id)).length;
      return `
        <div class="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-white shadow-xs">
          <span class="status-badge" style="background-color: ${s.bg}; color: ${s.text};">
            <span class="status-dot" style="background-color: ${s.color};"></span>
            ${s.name}
          </span>
          <div class="flex items-center gap-1.5 shrink-0">
            <span class="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
              ${count} шт.
            </span>
            <button onclick="editStatusPrompt(${s.id})" class="admin-only p-1 text-slate-400 hover:text-indigo-600 rounded-lg transition" title="Редактировать статус">
              <i data-lucide="edit-3" class="w-3.5 h-3.5"></i>
            </button>
            <button onclick="deleteStatusPrompt(${s.id})" class="admin-only p-1 text-slate-400 hover:text-rose-600 rounded-lg transition" title="Удалить статус">
              <i data-lucide="trash-2" class="w-3.5 h-3.5 text-rose-500"></i>
            </button>
          </div>
        </div>
      `;
    }).join("");
  }

  initIcons();
}

async function editStatusPrompt(id) {
  const st = window.db.getStatusById(id);
  if (!st) return;
  const newName = prompt(`Новое название статуса:`, st.name);
  if (newName === null) return;
  const newColor = prompt(`Цвет статуса в HEX (например #10B981):`, st.color);
  if (newColor === null) return;

  try {
    await window.db.updateStatus(id, {
      name: newName,
      color: newColor.trim() || st.color
    });
    showToast(`Статус обновлен`, "success");
    renderAllViews();
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function deleteStatusPrompt(id) {
  const st = window.db.getStatusById(id);
  if (!st) return;
  if (confirm(`Удалить статус «${st.name}»?`)) {
    try {
      await window.db.deleteStatus(id);
      showToast(`Статус «${st.name}» удален`, "info");
      renderAllViews();
    } catch (e) {
      showToast(e.message, "error");
    }
  }
}

async function editEmployeePrompt(id) {
  const emp = window.db.getEmployeeById(id);
  if (!emp) return;
  const newName = prompt(`Редактирование ФИО сотрудника:`, emp.full_name);
  if (newName !== null) {
    try {
      await window.db.updateEmployee(id, { full_name: newName });
      showToast(`ФИО сотрудника обновлено`, "success");
      renderAllViews();
    } catch (e) {
      showToast(e.message, "error");
    }
  }
}

async function deleteEmployeePrompt(id) {
  const emp = window.db.getEmployeeById(id);
  if (!emp) return;
  if (confirm(`Удалить сотрудника «${emp.full_name}»?`)) {
    try {
      await window.db.deleteEmployee(id);
      showToast(`Сотрудник «${emp.full_name}» удален`, "info");
      renderAllViews();
    } catch (e) {
      showToast(e.message, "error");
    }
  }
}

async function editEquipmentTypePrompt(id) {
  const item = window.db.getEquipmentTypeById(id);
  if (!item) return;
  const newName = prompt(`Новое наименование:`, item.name);
  if (newName !== null) {
    try {
      await window.db.updateEquipmentType(id, newName);
      showToast(`Тип переименован`, "success");
      renderAllViews();
    } catch (e) {
      showToast(e.message, "error");
    }
  }
}

async function deleteEquipmentTypePrompt(id) {
  const item = window.db.getEquipmentTypeById(id);
  if (!item) return;
  if (confirm(`Удалить наименование «${item.name}»?`)) {
    try {
      await window.db.deleteEquipmentType(id);
      showToast(`Тип «${item.name}» удален`, "info");
      renderAllViews();
    } catch (e) {
      showToast(e.message, "error");
    }
  }
}

async function toggleEmployeeArchiveStatus(id) {
  try {
    const emp = await window.db.toggleEmployeeArchive(id);
    showToast(`Сотрудник ${emp.full_name} ${emp.status === 'archived' ? 'в архиве' : 'активен'}`, "info");
    renderAllViews();
  } catch (e) {
    showToast(e.message, "error");
  }
}

// ----------------------------------------------------------------------------
// 7. Модальные окна
// ----------------------------------------------------------------------------
function initQuickModals() {
  const btnQuickAddType = document.getElementById("btn-quick-add-type");
  const modalQuickType = document.getElementById("modal-quick-type");
  const btnCloseQuickType = document.getElementById("btn-close-quick-type");
  const formQuickType = document.getElementById("form-quick-type");

  if (btnQuickAddType && modalQuickType) {
    btnQuickAddType.addEventListener("click", () => modalQuickType.classList.remove("hidden"));
    if (btnCloseQuickType) btnCloseQuickType.addEventListener("click", () => modalQuickType.classList.add("hidden"));

    if (formQuickType) {
      formQuickType.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const input = document.getElementById("quick-type-name");
          const name = input.value.trim();
          const created = await window.db.addEquipmentType(name);
          showToast(`Наименование «${name}» добавлено!`, "success");
          input.value = "";
          modalQuickType.classList.add("hidden");
          refreshFormDropdowns();
          document.getElementById("inflow-type").value = created.id;
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    }
  }

  const modalHistory = document.getElementById("modal-equipment-history");
  const btnCloseHistory = document.getElementById("btn-close-equipment-history");
  if (btnCloseHistory && modalHistory) {
    btnCloseHistory.addEventListener("click", () => modalHistory.classList.add("hidden"));
  }

  const btnCardPrint = document.getElementById("btn-card-print-label");
  if (btnCardPrint) {
    btnCardPrint.addEventListener("click", () => {
      if (currentCardSN) openPrintLabelsModal([currentCardSN]);
    });
  }

  const formCard = document.getElementById("form-equipment-card");
  if (formCard) {
    formCard.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!currentCardSN || !window.db.isSuperEditorMode()) return;
      const saveBtn = document.getElementById("btn-card-save");
      setButtonLoading(saveBtn, true, "Сохранение...");
      try {
        await window.db.updateEquipmentFull(currentCardSN, {
          equipment_type_id: document.getElementById("card-edit-type").value,
          imei: document.getElementById("card-edit-imei").value.trim() || null,
          operator: document.getElementById("card-edit-operator").value || null,
          status_id: document.getElementById("card-edit-status").value,
          warehouse_name: document.getElementById("card-edit-warehouse").value.trim() || null,
          current_employee_id: document.getElementById("card-edit-employee").value || null,
          current_account_number: document.getElementById("card-edit-account").value.trim() || null,
          current_order_number: document.getElementById("card-edit-order").value.trim() || null,
          order_date: document.getElementById("card-edit-order-date").value || null,
          receipt_doc_number: document.getElementById("card-edit-doc-number").value.trim() || null,
          receipt_doc_date: document.getElementById("card-edit-doc-date").value || null,
          in_track_trace: document.getElementById("card-edit-track-trace").checked,
          comments: document.getElementById("card-edit-comments").value.trim() || null
        });
        showToast(`Карточка ${currentCardSN} сохранена`, "success");
        openEquipmentHistoryModal(currentCardSN);
        renderWarehouse();
        renderDashboard();
        if (activeInventoryId && window.db.isSuperEditorMode()) {
          renderInventoryWorkspace();
        }
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        setButtonLoading(saveBtn, false);
      }
    });
  }
}

function openEquipmentHistoryModal(sn, timelineOnly = false) {
  const modal = document.getElementById("modal-equipment-history");
  if (!modal) return;

  const eq = window.db.getEquipmentWithDetails().find(e => e.serial_number.toLowerCase() === sn.toLowerCase());
  if (!eq) {
    showToast(`Оборудование ${sn} не найдено`, "error");
    return;
  }

  currentCardSN = eq.serial_number;
  document.getElementById("history-modal-sn").innerText = eq.serial_number;
  document.getElementById("history-modal-type").innerText = eq.type_name;
  document.getElementById("history-modal-imei").innerText = eq.imei || "—";
  const docText = eq.receipt_doc_number
    ? ` • Док: ${eq.receipt_doc_number}${eq.receipt_doc_date ? ` от ${eq.receipt_doc_date}` : ""}`
    : "";
  const opText = eq.operator ? ` • ${eq.operator}` : "";
  document.getElementById("history-modal-date").innerText = `${eq.received_date}${opText}${docText} • T&T: ${eq.in_track_trace ? "Да" : "Нет"}`;
  
  const statusEl = document.getElementById("history-modal-status");
  statusEl.style.backgroundColor = eq.status_bg;
  statusEl.style.color = eq.status_text;
  statusEl.innerHTML = `<span class="status-dot" style="background-color: ${eq.status_color};"></span> ${eq.status_name}`;

  const formCard = document.getElementById("form-equipment-card");
  const isSuper = window.db.isSuperEditorMode();
  if (formCard) {
    formCard.classList.toggle("hidden", Boolean(timelineOnly));
  }

  // Заполняем форму карточки оборудования (только когда доступна Супер-редактору)
  if (!timelineOnly && isSuper) {
  const typeSel = document.getElementById("card-edit-type");
  const statusSel = document.getElementById("card-edit-status");
  const empSel = document.getElementById("card-edit-employee");

  if (typeSel) {
    typeSel.innerHTML = window.db.getEquipmentTypes().map(t => `<option value="${t.id}">${t.name}</option>`).join("");
    typeSel.value = eq.equipment_type_id || "";
  }
  if (statusSel) {
    statusSel.innerHTML = window.db.getStatuses().map(s => `<option value="${s.id}">${s.name}</option>`).join("");
    statusSel.value = eq.status_id || "";
  }
  if (empSel) {
    empSel.innerHTML = '<option value="">— Не привязан —</option>' +
      window.db.getEmployees(true).map(e => `<option value="${e.id}">${e.full_name}${e.status === "archived" ? " (архив)" : ""}</option>`).join("");
    empSel.value = eq.current_employee_id || "";
  }

  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ""; };
  setVal("card-edit-imei", eq.imei || "");
  setVal("card-edit-operator", eq.operator || "");
  setVal("card-edit-warehouse", eq.warehouse_name || "");
  setVal("card-edit-account", eq.current_account_number || "");
  setVal("card-edit-order", eq.current_order_number || "");
  setVal("card-edit-order-date", eq.order_date || "");
  setVal("card-edit-doc-number", eq.receipt_doc_number || "");
  setVal("card-edit-doc-date", eq.receipt_doc_date || "");
  setVal("card-edit-comments", eq.comments || "");
  const chkTT = document.getElementById("card-edit-track-trace");
  if (chkTT) chkTT.checked = Boolean(eq.in_track_trace);

  const lastInvEl = document.getElementById("card-last-inventoried");
  if (lastInvEl) {
    lastInvEl.textContent = eq.last_inventoried_at
      ? `Последняя сверка: ${String(eq.last_inventoried_at).replace("T", " ").slice(0, 16)}`
      : "Инвентаризация: не проводилась";
  }

    if (formCard) {
      formCard.querySelectorAll("input, select, textarea").forEach(el => {
        el.disabled = false;
      });
    }
  }

  const movements = window.db.getMovementsByEquipment(sn);
  const timelineContainer = document.getElementById("history-modal-timeline");

  if (movements.length === 0) {
    timelineContainer.innerHTML = `<p class="text-xs text-slate-400 italic py-4 text-center">История перемещений отсутствует</p>`;
  } else {
    timelineContainer.innerHTML = movements.map((m) => {
      return `
        <div class="relative pl-6 pb-4 border-l-2 border-indigo-100 last:border-0">
          <div class="absolute -left-1.5 top-0.5 w-3 h-3 rounded-full bg-indigo-600 ring-4 ring-indigo-50"></div>
          <div class="flex items-center justify-between text-xs mb-1">
            <span class="font-bold text-slate-800 text-xs sm:text-sm">${m.process_type}</span>
            <span class="text-slate-400 font-mono text-[10px] sm:text-xs">${m.movement_datetime}</span>
          </div>
          <p class="text-xs text-slate-600 mb-1">
            ${m.from_location || m.to_location ? `<span class="text-slate-500">${m.from_location || '—'}</span> &rarr; <b>${m.to_location || '—'}</b><br>` : ''}
            ${m.employee_name !== '—' ? `Инициатор: <b>${m.employee_name}</b><br>` : ''}
            ${m.created_by ? `Кем проведено: <b>${m.created_by}</b><br>` : ''}
            ${m.account_number ? `Л/С: <b>${m.account_number}</b> ` : ''}
            ${m.order_number ? `Заказ: <b>${m.order_number}</b>` : ''}
          </p>
          ${m.notes ? `<div class="bg-slate-50 p-2 rounded text-xs text-slate-700 border border-slate-200/70 mt-1">${m.notes}</div>` : ''}
        </div>
      `;
    }).join("");
  }

  modal.classList.remove("hidden");
  initIcons();
}

// ----------------------------------------------------------------------------
// 8. Toast-уведомления
// ----------------------------------------------------------------------------
function showToast(message, type = "success") {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;

  let iconName = "check-circle-2";
  if (type === "error") iconName = "alert-circle";
  if (type === "info") iconName = "info";

  toast.innerHTML = `
    <i data-lucide="${iconName}" class="w-5 h-5 shrink-0"></i>
    <span class="flex-1 text-xs sm:text-sm">${message}</span>
  `;

  container.appendChild(toast);
  initIcons();

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-10px) scale(0.95)";
    setTimeout(() => toast.remove(), 200);
  }, 3500);
}

// ----------------------------------------------------------------------------
// 9. Модуль «Инвентаризация» (строго Супер-редактор)
// ----------------------------------------------------------------------------
function initInventory() {
  const formNew = document.getElementById("form-new-inventory");
  if (formNew) {
    formNew.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!window.db.isSuperEditorMode()) return;
      const titleInput = document.getElementById("new-inventory-title");
      const title = titleInput?.value.trim();
      const btn = formNew.querySelector("button[type='submit']");
      setButtonLoading(btn, true, "Создание...");
      try {
        const created = await window.db.createInventory(title);
        if (titleInput) titleInput.value = "";
        activeInventoryId = created.id;
        showToast(`Ревизия «${created.title}» создана`, "success");
        await renderInventoryTab();
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        setButtonLoading(btn, false);
      }
    });
  }

  const searchInp = document.getElementById("inventory-search");
  if (searchInp) {
    searchInp.addEventListener("input", () => renderInventoryWorkspace());
  }

  const filterWrap = document.getElementById("inventory-filter-buttons");
  if (filterWrap) {
    filterWrap.querySelectorAll(".inv-filter-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        setInventoryFilter(btn.getAttribute("data-inv-filter"));
      });
    });
  }

  const btnBulkPrint = document.getElementById("btn-inventory-bulk-print");
  if (btnBulkPrint) {
    btnBulkPrint.addEventListener("click", bulkPrintInventoryLabels);
  }

  const btnComplete = document.getElementById("btn-inventory-complete");
  if (btnComplete) {
    btnComplete.addEventListener("click", completeActiveInventory);
  }
}

async function renderInventoryTab() {
  if (!window.db.isSuperEditorMode()) return;
  try {
    await window.db.refreshInventories();
  } catch (e) {
    showToast("Ошибка загрузки инвентаризаций: " + e.message, "error");
  }

  const listEl = document.getElementById("inventory-revisions-list");
  const inventories = window.db.getInventories();

  if (!activeInventoryId && inventories.length > 0) {
    const activeRev = inventories.find(inv => inv.status === "in_progress") || inventories[0];
    activeInventoryId = activeRev.id;
  }

  if (listEl) {
    if (inventories.length === 0) {
      listEl.innerHTML = `<p class="text-xs text-slate-400 italic">Ревизий пока нет. Создайте первую выше.</p>`;
    } else {
      listEl.innerHTML = inventories.map(inv => {
        const isSelected = Number(inv.id) === Number(activeInventoryId);
        const isDone = inv.status === "completed";
        return `
          <button type="button" onclick="selectInventory(${inv.id})" class="px-3 py-2 rounded-xl border text-left transition flex items-center gap-2 ${isSelected ? 'border-indigo-500 bg-indigo-50/70 text-indigo-800 shadow-2xs' : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'}">
            <span class="w-2 h-2 rounded-full ${isDone ? 'bg-emerald-500' : 'bg-amber-500'}"></span>
            <span class="text-xs font-semibold">${escapeAttr(inv.title)}</span>
            <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">${isDone ? 'Завершена' : 'В работе'}</span>
          </button>
        `;
      }).join("");
    }
  }

  renderInventoryWorkspace();
}

function selectInventory(id) {
  activeInventoryId = id;
  renderInventoryTab();
}

function setInventoryFilter(filter) {
  inventoryFilter = filter || "all";
  document.querySelectorAll(".inv-filter-btn").forEach(btn => {
    const active = btn.getAttribute("data-inv-filter") === inventoryFilter;
    btn.className = active
      ? "inv-filter-btn active px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white"
      : "inv-filter-btn px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600";
  });
  renderInventoryWorkspace();
}

function renderInventoryWorkspace() {
  const workspace = document.getElementById("inventory-workspace");
  if (!workspace || !window.db.isSuperEditorMode()) return;

  const inv = window.db.getInventories().find(i => Number(i.id) === Number(activeInventoryId));
  if (!inv) {
    workspace.classList.add("hidden");
    return;
  }
  workspace.classList.remove("hidden");

  const isCompleted = inv.status === "completed";
  document.getElementById("inventory-active-title").textContent = inv.title;
  const badge = document.getElementById("inventory-active-status-badge");
  if (badge) {
    badge.textContent = isCompleted ? "Завершена" : "В работе";
    badge.className = isCompleted
      ? "px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700"
      : "px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800";
  }

  const btnComplete = document.getElementById("btn-inventory-complete");
  if (btnComplete) btnComplete.classList.toggle("hidden", isCompleted);

  const items = window.db.getInventoryItems(inv.id);
  const total = items.length;
  const okCount = items.filter(i => i.check_result === "ok").length;
  const mismatchCount = items.filter(i => i.check_result === "mismatch").length;
  const pendingCount = items.filter(i => !i.check_result || i.check_result === "pending").length;
  const checkedCount = okCount + mismatchCount;
  const pct = total > 0 ? Math.round((checkedCount / total) * 100) : 0;

  document.getElementById("inventory-progress-text").textContent = `Проверено ${checkedCount} из ${total} (${pct}%)`;
  document.getElementById("inventory-progress-bar").style.width = `${pct}%`;
  document.getElementById("inv-count-ok").textContent = okCount;
  document.getElementById("inv-count-mismatch").textContent = mismatchCount;
  document.getElementById("inv-count-pending").textContent = pendingCount;

  const eqMap = new Map(window.db.getEquipmentWithDetails().map(e => [e.serial_number, e]));
  const query = (document.getElementById("inventory-search")?.value || "").toLowerCase().trim();

  let filtered = items.map(item => ({
    ...item,
    eq: eqMap.get(item.equipment_sn) || null
  }));

  if (inventoryFilter === "pending") {
    filtered = filtered.filter(i => !i.check_result || i.check_result === "pending");
  } else if (inventoryFilter === "mismatch") {
    filtered = filtered.filter(i => i.check_result === "mismatch");
  } else if (inventoryFilter === "nodocs") {
    filtered = filtered.filter(i => !i.docs_checked);
  }

  if (query) {
    filtered = filtered.filter(i => {
      const eq = i.eq;
      return (
        i.equipment_sn.toLowerCase().includes(query) ||
        (eq?.imei && eq.imei.toLowerCase().includes(query)) ||
        (eq?.current_account_number && eq.current_account_number.toLowerCase().includes(query)) ||
        (eq?.employee_name && eq.employee_name.toLowerCase().includes(query)) ||
        (eq?.type_name && eq.type_name.toLowerCase().includes(query))
      );
    });
  }

  const container = document.getElementById("inventory-items-list");
  if (!container) return;

  if (filtered.length === 0) {
    container.innerHTML = `<div class="bg-white rounded-2xl border border-slate-200 p-6 text-center text-xs text-slate-400">Позиции не найдены</div>`;
    return;
  }

  const quickTags = ["Нет аренды", "Снято за долг", "Передано без оформления", "Нет документов"];

  container.innerHTML = filtered.map(item => {
    const eq = item.eq;
    const isOk = item.check_result === "ok";
    const isMismatch = item.check_result === "mismatch";
    const rowBorder = isOk
      ? "border-emerald-300 bg-emerald-50/30"
      : isMismatch
        ? "border-rose-300 bg-rose-50/30"
        : "border-slate-200/80 bg-white";

    const holderInfo = eq
      ? (eq.employee_name !== "—" ? eq.employee_name : (eq.current_account_number ? `Л/С: ${eq.current_account_number}` : (eq.warehouse_name || "—")))
      : "—";

    return `
      <div class="rounded-2xl border ${rowBorder} p-3.5 shadow-2xs space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2 min-w-0">
            <button type="button" onclick="openEquipmentHistoryModal('${escapeAttr(item.equipment_sn)}')" class="font-mono font-bold text-sm text-indigo-600 hover:underline">${item.equipment_sn}</button>
            <span class="text-xs font-semibold text-slate-800">${eq ? eq.type_name : "—"}</span>
            ${eq?.operator ? renderOperatorBadge(eq.operator) : ""}
            <span class="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">${item.system_status_snapshot || (eq?.status_name || "—")}</span>
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" onclick="openPrintLabelsModal(['${escapeAttr(item.equipment_sn)}'])" class="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-[11px] font-medium inline-flex items-center gap-1" title="Печать этикетки">
              <i data-lucide="printer" class="w-3.5 h-3.5"></i> Этикетка
            </button>
            <button type="button" onclick="openEquipmentHistoryModal('${escapeAttr(item.equipment_sn)}')" class="px-2 py-1 rounded-lg border border-indigo-200 text-indigo-600 hover:bg-indigo-50 text-[11px] font-semibold">
              Открыть карточку
            </button>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
          <span>Держатель / Л/С: <b class="text-slate-700">${holderInfo}</b></span>
          ${eq?.current_order_number ? `<span>Наряд: <b class="font-mono text-slate-700">${eq.current_order_number}</b></span>` : ""}
          ${eq?.receipt_doc_number ? `<span>Акт: <b class="text-slate-700">${eq.receipt_doc_number}</b></span>` : ""}
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <label class="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input type="checkbox" ${item.docs_checked ? "checked" : ""} ${isCompleted ? "disabled" : ""} onchange="toggleInventoryDocs(${item.id}, this.checked)" class="w-4 h-4 text-indigo-600 rounded">
            Документы проверены
          </label>
          ${!isCompleted ? `
            <div class="flex items-center gap-2">
              <button type="button" onclick="markInventoryOk(${item.id}, '${escapeAttr(item.equipment_sn)}')" class="px-3 py-1.5 rounded-lg text-xs font-semibold transition inline-flex items-center gap-1 ${isOk ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'}">
                <i data-lucide="check" class="w-3.5 h-3.5"></i> Всё ОК
              </button>
              <button type="button" onclick="markInventoryMismatch(${item.id})" class="px-3 py-1.5 rounded-lg text-xs font-semibold transition inline-flex items-center gap-1 ${isMismatch ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'}">
                <i data-lucide="alert-triangle" class="w-3.5 h-3.5"></i> Расхождение
              </button>
            </div>
          ` : `<span class="text-xs font-bold ${isOk ? 'text-emerald-600' : isMismatch ? 'text-rose-600' : 'text-slate-400'}">${isOk ? 'ОК' : isMismatch ? 'Расхождение' : 'Не проверено'}</span>`}
        </div>

        ${isMismatch || item.comment ? `
          <div class="bg-rose-50/70 border border-rose-200 rounded-xl p-2.5 space-y-2">
            ${!isCompleted ? `
              <div class="flex flex-wrap gap-1.5">
                ${quickTags.map(tag => `<button type="button" onclick="applyInventoryTag(${item.id}, '${escapeAttr(tag)}')" class="px-2 py-0.5 rounded-md bg-white border border-rose-200 text-[11px] font-medium text-rose-700 hover:bg-rose-100">${tag}</button>`).join("")}
              </div>
            ` : ""}
            <div class="flex gap-2">
              <input type="text" id="inv-comment-${item.id}" value="${escapeAttr(item.comment || "")}" ${isCompleted ? "disabled" : ""} placeholder="Комментарий по расхождению..." class="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-rose-200 bg-white focus:outline-none">
              ${!isCompleted ? `<button type="button" onclick="saveInventoryComment(${item.id})" class="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700">Сохранить</button>` : ""}
            </div>
          </div>
        ` : ""}
      </div>
    `;
  }).join("");

  initIcons();
}

async function toggleInventoryDocs(itemId, checked) {
  try {
    await window.db.updateInventoryItem(itemId, { docs_checked: checked });
  } catch (err) {
    showToast(err.message, "error");
    renderInventoryWorkspace();
  }
}

async function markInventoryOk(itemId, sn) {
  try {
    await window.db.updateInventoryItem(itemId, {
      check_result: "ok",
      docs_checked: true,
      equipment_sn: sn
    });
    renderInventoryWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function markInventoryMismatch(itemId) {
  try {
    await window.db.updateInventoryItem(itemId, { check_result: "mismatch" });
    renderInventoryWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function applyInventoryTag(itemId, tagText) {
  const inp = document.getElementById(`inv-comment-${itemId}`);
  const current = inp ? inp.value.trim() : "";
  const next = current ? `${current}; ${tagText}` : tagText;
  if (inp) inp.value = next;
  await saveInventoryComment(itemId);
}

async function saveInventoryComment(itemId) {
  const inp = document.getElementById(`inv-comment-${itemId}`);
  const comment = inp ? inp.value.trim() : "";
  try {
    await window.db.updateInventoryItem(itemId, { comment, check_result: "mismatch" });
    showToast("Комментарий сохранён", "success");
    renderInventoryWorkspace();
  } catch (err) {
    showToast(err.message, "error");
  }
}

function bulkPrintInventoryLabels() {
  if (!activeInventoryId) return;
  const items = window.db.getInventoryItems(activeInventoryId);
  const query = (document.getElementById("inventory-search")?.value || "").toLowerCase().trim();
  let list = items;
  if (inventoryFilter === "pending") list = list.filter(i => !i.check_result || i.check_result === "pending");
  else if (inventoryFilter === "mismatch") list = list.filter(i => i.check_result === "mismatch");
  else if (inventoryFilter === "nodocs") list = list.filter(i => !i.docs_checked);
  if (query) list = list.filter(i => i.equipment_sn.toLowerCase().includes(query));

  const sns = list.map(i => i.equipment_sn);
  if (sns.length === 0) {
    showToast("Нет позиций для печати этикеток", "info");
    return;
  }
  openPrintLabelsModal(sns);
}

async function completeActiveInventory() {
  if (!activeInventoryId) return;
  if (!confirm("Завершить текущую инвентаризацию и зафиксировать результат в архиве?")) return;
  try {
    await window.db.completeInventory(activeInventoryId);
    showToast("Инвентаризация завершена", "success");
    await renderInventoryTab();
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ----------------------------------------------------------------------------
// 10. Встроенный сканер штрихкодов (html5-qrcode)
// ----------------------------------------------------------------------------
function initQrScanner() {
  document.querySelectorAll(".btn-scan-barcode").forEach(btn => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-scan-target");
      const mode = btn.getAttribute("data-scan-mode") || "single";
      openQrScanner(targetId, mode === "batch");
    });
  });

  const btnClose = document.getElementById("btn-close-qr-scanner");
  const btnStop = document.getElementById("btn-stop-qr-scanner");
  if (btnClose) btnClose.addEventListener("click", closeQrScanner);
  if (btnStop) btnStop.addEventListener("click", closeQrScanner);
}

function playScanFeedback() {
  try {
    if (navigator.vibrate) navigator.vibrate(80);
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 1040;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => { osc.stop(); ctx.close(); }, 90);
    }
  } catch (e) {}
}

async function openQrScanner(targetId, continuous = false) {
  if (typeof Html5Qrcode === "undefined") {
    showToast("Библиотека сканера не загружена. Проверьте подключение к интернету.", "error");
    return;
  }
  if (qrScannerBusy) return;
  qrScannerBusy = true;

  const modal = document.getElementById("modal-qr-scanner");
  const titleEl = document.getElementById("qr-scanner-title");
  const statusEl = document.getElementById("qr-scanner-status");
  if (!modal) {
    qrScannerBusy = false;
    return;
  }

  qrScannerConfig = { targetId, continuous, lastScanned: "", lastTime: 0 };
  if (titleEl) {
    titleEl.textContent = continuous ? "Потоковое сканирование в партию" : "Сканирование штрихкода";
  }
  if (statusEl) {
    statusEl.textContent = continuous
      ? "Наведите камеру на штрихкоды — каждый код добавится новой строкой"
      : "Наведите камеру на штрихкод / серийный номер";
  }

  modal.classList.remove("hidden");

  try {
    if (qrScannerInstance) {
      await _stopQrInstanceOnly();
      await new Promise(r => setTimeout(r, 150));
    }

    const formats = typeof Html5QrcodeSupportedFormats !== "undefined"
      ? [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.QR_CODE
        ]
      : undefined;

    let candidateCode = "";
    let candidateCount = 0;

    qrScannerInstance = new Html5Qrcode("qr-reader", formats ? { formatsToSupport: formats, verbose: false } : false);
    const baseConfig = {
      fps: 12,
      qrbox: { width: 250, height: 95 },
      disableFlip: false
    };
    const hdConfig = {
      ...baseConfig,
      videoConstraints: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } }
    };

    const onDecodeSuccess = async (decodedText) => {
      const code = String(decodedText || "").trim();
      if (!code || code.length < 5 || /\s/.test(code) || /^https?:\/\//i.test(code)) return;

      const isValidImei = /^\d{15}$/.test(code);
      if (!isValidImei) {
        if (code === candidateCode) {
          candidateCount++;
        } else {
          candidateCode = code;
          candidateCount = 1;
        }
        if (candidateCount < 2) return;
      }

      const now = Date.now();
      if (code === qrScannerConfig.lastScanned && now - qrScannerConfig.lastTime < 1800) return;
      qrScannerConfig.lastScanned = code;
      qrScannerConfig.lastTime = now;
      candidateCode = "";
      candidateCount = 0;

      playScanFeedback();

      if (qrScannerConfig.continuous) {
        const exists = batchRows.some(r =>
          (r.serial_number || "").trim().toLowerCase() === code.toLowerCase() ||
          (r.imei || "").trim().toLowerCase() === code.toLowerCase()
        );
        if (exists) {
          if (statusEl) statusEl.textContent = `Дубликат пропущен: ${code}`;
          showToast(`Код ${code} уже есть в списке партии`, "info");
          return;
        }
        const fieldKey = isValidImei ? "imei" : "serial_number";
        if (batchRows.length === 1 && !batchRows[0].serial_number.trim() && !batchRows[0].imei.trim()) {
          batchRows[0][fieldKey] = code;
        } else {
          batchRows.push({
            serial_number: isValidImei ? "" : code,
            imei: isValidImei ? code : "",
            account_number: "",
            order_date: ""
          });
        }
        renderBatchRows();
        saveInflowDraft();
        if (statusEl) statusEl.textContent = `Добавлен ${isValidImei ? "IMEI" : "S/N"}: ${code} (строк: ${batchRows.length})`;
        showToast(`Добавлен ${isValidImei ? "IMEI" : "S/N"}: ${code}`, "success");
      } else {
        const targetEl = document.getElementById(qrScannerConfig.targetId);
        let valueToFill = code;
        let toastMsg = `Считан код: ${code}`;

        if (["issue-sn", "install-sn", "return-sn"].includes(qrScannerConfig.targetId)) {
          const found = window.db.findEquipmentByCode(code);
          if (found) {
            valueToFill = found.serial_number;
            if (found.serial_number.toLowerCase() !== code.toLowerCase()) {
              toastMsg = `Найден по IMEI → S/N: ${found.serial_number}`;
            }
          }
        }

        if (targetEl) {
          targetEl.value = valueToFill;
          targetEl.dispatchEvent(new Event("input", { bubbles: true }));
        }
        await closeQrScanner(true);
        showToast(toastMsg, "success");
      }
    };

    try {
      await qrScannerInstance.start({ facingMode: "environment" }, hdConfig, onDecodeSuccess);
    } catch (constraintErr) {
      // Если камера не поддерживает videoConstraints или предыдущий поток не до конца освобождён
      await new Promise(r => setTimeout(r, 150));
      if (qrScannerInstance) {
        await qrScannerInstance.start({ facingMode: "environment" }, baseConfig, onDecodeSuccess);
      }
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = "Не удалось запустить камеру: " + (err?.message || err);
    showToast("Не удалось открыть камеру. Проверьте разрешения браузера.", "error");
    await _stopQrInstanceOnly();
  } finally {
    qrScannerBusy = false;
  }
}

async function _stopQrInstanceOnly() {
  const inst = qrScannerInstance;
  qrScannerInstance = null;
  if (!inst) return;
  try {
    const state = typeof inst.getState === "function" ? inst.getState() : 2;
    if (state === 2 || state === 3) {
      await inst.stop();
    }
  } catch (e) {}
  try {
    inst.clear();
  } catch (e) {}
}

async function closeQrScanner(hideModal = true) {
  if (qrScannerBusy) {
    // Даём текущему start() завершиться, но модалку при запросе пользователя прячем сразу
    if (hideModal) {
      const modal = document.getElementById("modal-qr-scanner");
      if (modal) modal.classList.add("hidden");
    }
    setTimeout(() => { _stopQrInstanceOnly(); }, 250);
    return;
  }
  qrScannerBusy = true;
  try {
    await _stopQrInstanceOnly();
  } finally {
    qrScannerBusy = false;
    if (hideModal) {
      const modal = document.getElementById("modal-qr-scanner");
      if (modal) modal.classList.add("hidden");
    }
  }
}

// ----------------------------------------------------------------------------
// 11. Генерация и печать этикеток (JsBarcode Code 128)
// ----------------------------------------------------------------------------
function initPrintLabels() {
  const btnClose = document.getElementById("btn-close-print-labels");
  const modal = document.getElementById("modal-print-labels");
  if (btnClose && modal) {
    btnClose.addEventListener("click", closePrintLabelsModal);
  }
}

function closePrintLabelsModal() {
  const modal = document.getElementById("modal-print-labels");
  if (modal) modal.classList.add("hidden");
}

function openPrintLabelsModal(serialNumbers) {
  const sns = Array.from(new Set((serialNumbers || []).map(s => String(s || "").trim()).filter(Boolean)));
  if (sns.length === 0) return;

  if (typeof JsBarcode === "undefined") {
    showToast("Библиотека печати штрихкодов не загружена", "error");
    return;
  }

  const eqMap = new Map(window.db.getEquipmentWithDetails().map(e => [e.serial_number.toLowerCase(), e]));
  const sheet = document.getElementById("print-labels-sheet");
  const countEl = document.getElementById("print-labels-count");
  const modal = document.getElementById("modal-print-labels");
  if (!sheet || !modal) return;

  if (countEl) countEl.textContent = `(${sns.length} шт.)`;

  sheet.innerHTML = sns.map((sn, idx) => {
    const eq = eqMap.get(sn.toLowerCase());
    const hasImei = Boolean(eq?.imei && eq.imei.trim());
    const barcodeValue = hasImei ? eq.imei.trim() : sn;
    const last4 = barcodeValue.length > 4 ? `...${barcodeValue.slice(-4)}` : barcodeValue;
    const codeTag = hasImei ? `IMEI ${last4}` : `SN ${last4}`;
    const rawModel = eq?.type_name || "Оборудование";
    const shortModel = rawModel.length > 26 ? `${rawModel.slice(0, 24)}..` : rawModel;
    const recDate = eq?.received_date || "—";

    return `
      <div class="barcode-label-card" data-barcode-val="${escapeAttr(barcodeValue)}">
        <svg id="barcode-svg-${idx}"></svg>
        <div class="barcode-label-meta">
          <div class="font-mono font-bold text-xs tracking-wider text-slate-900">${escapeAttr(codeTag)}</div>
          <div class="text-[10px] font-semibold text-slate-800 truncate">${escapeAttr(shortModel)}</div>
          <div class="text-[9px] text-slate-500 font-mono">${escapeAttr(recDate)}</div>
        </div>
      </div>
    `;
  }).join("");

  sns.forEach((sn, idx) => {
    const svgEl = document.getElementById(`barcode-svg-${idx}`);
    if (svgEl) {
      const eq = eqMap.get(sn.toLowerCase());
      const barcodeValue = (eq?.imei && eq.imei.trim()) ? eq.imei.trim() : sn;
      try {
        JsBarcode(svgEl, barcodeValue, {
          format: "CODE128",
          width: 1.6,
          height: 40,
          displayValue: false,
          margin: 4,
          background: "#ffffff",
          lineColor: "#000000"
        });
      } catch (e) {
        svgEl.outerHTML = `<div class="text-[10px] font-mono text-rose-600">${escapeAttr(barcodeValue)}</div>`;
      }
    }
  });

  modal.classList.remove("hidden");
  initIcons();
}
