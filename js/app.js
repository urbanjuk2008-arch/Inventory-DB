/**
 * app.js — Главный контроллер пользовательского интерфейса (v1.3.0)
 */

const INFLOW_DRAFT_KEY = "draft_inflow_form";
const UI_THEME_KEY = "ui_theme";
const UI_DENSITY_KEY = "ui_density";

let statusChartInstance = null;
let inflowMode = "single"; // "single" | "batch"
let batchRows = [{ serial_number: "", imei: "" }];
let warehouseCurrentPage = 1;

// Инициализация при загрузке страницы
document.addEventListener("DOMContentLoaded", async () => {
  const verEl = document.getElementById("app-version-badge");
  if (verEl) verEl.textContent = window.APP_VERSION || "v1.4.0";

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
  renderDashboard();
  renderWarehouse();
  renderMovements();
  renderSettings();
  refreshFormDropdowns();
  populateEditorsDatalist();
  initIcons();
}

function updateSyncStatusBadge(status) {
  const badge = document.getElementById("sync-status-badge");
  if (!badge) return;
  if (status === "saving") {
    badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200/80";
    badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span><span class="hidden lg:inline">Сохранение...</span>`;
  } else if (status === "offline") {
    badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-300";
    badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-600 animate-pulse"></span><span class="hidden lg:inline">Ошибка сети</span>`;
  } else if (status === "error") {
    badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200/80";
    badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-500"></span><span class="hidden lg:inline">Ошибка</span>`;
  } else {
    badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80";
    badge.innerHTML = `<span class="relative flex h-2 w-2"><span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span><span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span></span><span class="hidden lg:inline">Синхронизировано</span>`;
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
  const editorName = window.db.getEditorName();
  const statusText = document.getElementById("admin-mode-status-text");
  const headerName = document.getElementById("header-editor-name");
  const migrationCard = document.getElementById("local-migration-card");

  if (isEditor) {
    document.body.classList.add("editor-enabled", "admin-enabled");
    if (headerName) headerName.textContent = `Редактор: ${editorName}`;
    if (statusText) {
      statusText.innerHTML = `<span class="text-emerald-600 font-bold flex items-center gap-1.5"><i data-lucide="unlock" class="w-4 h-4"></i> РЕЖИМ РЕДАКТОРА (${editorName})</span>`;
    }
  } else {
    document.body.classList.remove("editor-enabled", "admin-enabled");
    if (headerName) headerName.textContent = "";
    if (statusText) {
      statusText.innerHTML = `<span class="text-slate-500 font-medium flex items-center gap-1.5"><i data-lucide="lock" class="w-4 h-4"></i> ТОЛЬКО ПРОСМОТР</span>`;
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
        const canonicalName = await window.db.loginEditor(nameVal, pinVal);
        if (modal) modal.classList.add("hidden");
        syncEditorModeUI();
        renderAllViews();
        showToast(`Добро пожаловать, ${canonicalName}! Режим редактора активирован.`, "success");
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
  const today = new Date().toISOString().slice(0, 10);
  const nowTime = new Date().toISOString().replace("T", " ").slice(0, 16);

  document.querySelectorAll(".input-today-date").forEach(input => {
    if (!input.value) input.value = today;
  });
  document.querySelectorAll(".input-now-datetime").forEach(input => {
    if (!input.value) input.value = nowTime;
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

  renderStatusChart(analytics.statusDistribution);
  renderEmployeeHoldings(analytics.employeeHoldings);
  renderRecentMovements(analytics.recentMovements);
}

function renderStatusChart(distribution) {
  const ctx = document.getElementById("statusChart");
  if (!ctx) return;

  const labels = distribution.map(d => `${d.name} (${d.count})`);
  const data = distribution.map(d => d.count);
  const bgColors = distribution.map(d => d.color);

  if (statusChartInstance) {
    statusChartInstance.destroy();
  }

  statusChartInstance = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels: labels,
      datasets: [{
        data: data,
        backgroundColor: bgColors,
        borderWidth: 2,
        borderColor: "#ffffff"
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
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
              const total = context.dataset.data.reduce((a, b) => a + b, 0);
              const val = context.raw || 0;
              const pct = total > 0 ? Math.round((val / total) * 100) : 0;
              return ` ${context.label}: ${val} шт. (${pct}%)`;
            }
          }
        }
      },
      cutout: "68%"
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
    renderBatchRows();
  } else {
    if (btnSingle) btnSingle.className = "inflow-mode-btn active px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-indigo-600 shadow-2xs transition";
    if (btnBatch) btnBatch.className = "inflow-mode-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-indigo-600 transition";
    if (singleFields) singleFields.classList.remove("hidden");
    if (batchFields) batchFields.classList.add("hidden");
    if (snInput) snInput.required = true;
  }
}

function renderBatchRows() {
  const tbody = document.getElementById("inflow-batch-rows");
  const countEl = document.getElementById("inflow-batch-count");
  if (!tbody) return;

  if (batchRows.length === 0) {
    batchRows = [{ serial_number: "", imei: "" }];
  }

  const validCount = batchRows.filter(r => r.serial_number && r.serial_number.trim()).length;
  if (countEl) countEl.textContent = `Позиций: ${validCount}`;

  const isEditor = window.db.isEditorMode();
  tbody.innerHTML = batchRows.map((row, idx) => `
    <tr class="border-b border-slate-100 last:border-0">
      <td class="px-3 py-1.5 text-xs text-slate-400 font-mono">${idx + 1}</td>
      <td class="px-2 py-1.5">
        <input type="text" data-batch-idx="${idx}" data-batch-field="serial_number" value="${escapeAttr(row.serial_number)}" ${!isEditor ? "disabled" : ""} placeholder="Серийный номер" class="batch-row-input w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:outline-none">
      </td>
      <td class="px-2 py-1.5">
        <input type="text" data-batch-idx="${idx}" data-batch-field="imei" value="${escapeAttr(row.imei)}" ${!isEditor ? "disabled" : ""} placeholder="IMEI (необяз.)" class="batch-row-input w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:outline-none">
      </td>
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
  batchRows.push({ serial_number: "", imei: "" });
  renderBatchRows();
  saveInflowDraft();
}

function removeBatchRow(idx) {
  if (batchRows.length <= 1) {
    batchRows = [{ serial_number: "", imei: "" }];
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
    const parts = line.split(/[;\t,\s]+/).map(p => p.trim()).filter(Boolean);
    if (parts.length > 0) {
      parsed.push({
        serial_number: parts[0],
        imei: parts[1] || ""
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
      doc_number: document.getElementById("inflow-doc-number")?.value || "",
      doc_date: document.getElementById("inflow-doc-date")?.value || "",
      track_trace: Boolean(document.getElementById("inflow-track-trace")?.checked),
      sn: document.getElementById("inflow-sn")?.value || "",
      imei: document.getElementById("inflow-imei")?.value || "",
      notes: document.getElementById("inflow-notes")?.value || "",
      batch_paste: document.getElementById("inflow-batch-paste")?.value || "",
      batch_rows: batchRows
    };
    const hasContent = draft.sn.trim() || draft.imei.trim() || draft.doc_number.trim() || draft.notes.trim() || draft.batch_paste.trim() || batchRows.some(r => r.serial_number.trim());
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

  const btnClearDraft = document.getElementById("btn-clear-inflow-draft");
  if (btnClearDraft) {
    btnClearDraft.addEventListener("click", () => {
      clearInflowDraft();
      document.getElementById("form-inflow").reset();
      document.getElementById("inflow-warehouse").value = "Основной склад";
      batchRows = [{ serial_number: "", imei: "" }];
      setInflowMode("single");
      setTodayDates();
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
            receipt_doc_number: docNumber || null,
            receipt_doc_date: docDate || null,
            in_track_trace: inTrackTrace
          }, itemsToSave, notes || "Массовый приход партии");

          showToast(`Успешно оприходовано позиций: ${created.length}!`, "success");
          clearInflowDraft();
          formInflow.reset();
          document.getElementById("inflow-warehouse").value = warehouseName;
          batchRows = [{ serial_number: "", imei: "" }];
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

    const eq = window.db.getEquipmentWithDetails().find(e => e.serial_number.toLowerCase() === sn.toLowerCase());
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
              <span class="font-mono font-bold text-sm text-indigo-600 truncate">${item.serial_number}</span>
              <span class="status-badge shrink-0" style="background-color: ${item.status_bg}; color: ${item.status_text};" onclick="openEquipmentHistoryModal('${item.serial_number}')">
                <span class="status-dot" style="background-color: ${item.status_color};"></span>
                ${item.status_name}
              </span>
            </div>

            <div class="flex items-center justify-between gap-2">
              <div class="text-xs font-semibold text-slate-800 leading-snug">${item.type_name}</div>
              <div class="view-only shrink-0">${renderOperatorBadge(item.operator)}</div>
              <select onchange="changeEquipmentOperator('${item.serial_number}', this.value, this)" class="editor-only text-[11px] px-2 py-1 rounded-lg border border-slate-300 bg-white shrink-0">
                <option value="" ${!item.operator ? "selected" : ""}>Опер.: —</option>
                <option value="Altel" ${item.operator === "Altel" ? "selected" : ""}>Altel</option>
                <option value="Kcell" ${item.operator === "Kcell" ? "selected" : ""}>Kcell</option>
              </select>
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
              <button onclick="openEquipmentHistoryModal('${item.serial_number}')" class="text-indigo-600 hover:text-indigo-800 font-semibold flex items-center gap-1">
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
              <div class="font-mono font-bold text-xs text-indigo-600">${item.serial_number}</div>
              <div class="font-mono text-[11px] text-gray-400 mt-0.5">${item.imei || '—'}</div>
            </td>
            <td class="px-3 py-3 text-xs font-medium text-gray-800">
              ${item.type_name}
            </td>
            <td class="px-3 py-3 text-xs">
              <div class="view-only">${renderOperatorBadge(item.operator)}</div>
              <select onchange="changeEquipmentOperator('${item.serial_number}', this.value, this)" class="editor-only text-[11px] px-2 py-1 rounded-lg border border-slate-300 bg-white">
                <option value="" ${!item.operator ? "selected" : ""}>—</option>
                <option value="Altel" ${item.operator === "Altel" ? "selected" : ""}>Altel</option>
                <option value="Kcell" ${item.operator === "Kcell" ? "selected" : ""}>Kcell</option>
              </select>
            </td>
            <td class="px-3 py-3 text-xs">
              <div class="flex flex-col items-start gap-1">
                <span class="status-badge cursor-pointer hover:opacity-85" style="background-color: ${item.status_bg}; color: ${item.status_text};" onclick="openEquipmentHistoryModal('${item.serial_number}')" title="Кликните для просмотра истории">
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
              <button onclick="openEquipmentHistoryModal('${item.serial_number}')" class="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg hover:bg-indigo-50 transition" title="История перемещений">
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
}

function openEquipmentHistoryModal(sn) {
  const modal = document.getElementById("modal-equipment-history");
  if (!modal) return;

  const eq = window.db.getEquipmentWithDetails().find(e => e.serial_number.toLowerCase() === sn.toLowerCase());
  if (!eq) {
    showToast(`Оборудование ${sn} не найдено`, "error");
    return;
  }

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
