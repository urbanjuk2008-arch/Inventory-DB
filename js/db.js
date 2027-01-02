/**
 * db.js — Облачный слой данных на базе Supabase (@supabase/supabase-js)
 * Нормализованные таблицы в PostgreSQL:
 *   - statuses, equipment_types, employees, equipment, movements, meta
 * Запись/обновление/удаление защищены RLS по заголовку x-editor-pin.
 */

const APP_VERSION = "v1.5.4";
window.APP_VERSION = APP_VERSION;

const SUPABASE_URL = "https://rzjliungudkglppduhcc.supabase.co";
const SUPABASE_KEY = "sb_publishable_QcIQk0kMwnFZRJh0s8WovQ_a10pRS0x";

const LEGACY_STORAGE_KEY = "inventory_asset_db_v1";
const EDITOR_PIN_SESSION_KEY = "editor_pin";
const EDITOR_NAME_SESSION_KEY = "editor_name";
const EDITOR_SUPER_SESSION_KEY = "editor_is_super";

class InventoryDatabase {
  constructor() {
    this.data = {
      statuses: [],
      equipment_types: [],
      employees: [],
      equipment: [],
      movements: [],
      editors: [],
      inventories: [],
      inventory_items: []
    };
    this.meta = {};
    this.syncStatus = "synced";
    this.onSyncStatusChange = null;
    this.onPinInvalidated = null;
  }

  _setSyncStatus(status) {
    this.syncStatus = status;
    if (typeof this.onSyncStatusChange === "function") {
      this.onSyncStatusChange(status);
    }
  }

  _getReadClient() {
    if (!window.supabase || !window.supabase.createClient) {
      throw new Error("Клиент Supabase не загружен. Проверьте подключение к интернету.");
    }
    return window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  }

  _getWriteClient() {
    const pin = this.getEditorPin();
    if (!pin) {
      throw new Error("Режим редактора не активирован. Введите PIN-код.");
    }
    if (!window.supabase || !window.supabase.createClient) {
      throw new Error("Клиент Supabase не загружен.");
    }
    return window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      global: {
        headers: {
          "x-editor-pin": pin
        }
      }
    });
  }

  _isRlsOrAuthError(error, status) {
    if (status === 401 || status === 403) return true;
    if (!error) return false;
    if (error.code === "42501" || error.status === 401 || error.status === 403) return true;
    const msg = String(error.message || "");
    return /row-level security|permission denied|42501|unauthorized|forbidden/i.test(msg);
  }

  _isNetworkError(error) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
    if (!error) return false;
    const msg = String(error.message || error || "");
    return /failed to fetch|networkerror|network request failed|load failed|timeout|err_internet_disconnected|offline/i.test(msg);
  }

  _handleWriteError(error, status) {
    if (this._isNetworkError(error)) {
      this._setSyncStatus("offline");
      const netErr = new Error("Нет соединения с базой. Данные не сохранены — не закрывайте страницу и повторите отправку после восстановления интернета");
      netErr.isNetworkError = true;
      throw netErr;
    }
    if (this._isRlsOrAuthError(error, status)) {
      this.clearEditorPin();
      this._setSyncStatus("error");
      if (typeof this.onPinInvalidated === "function") {
        this.onPinInvalidated();
      }
      throw new Error("Неверный PIN-код редактора");
    }
    this._setSyncStatus("error");
    throw new Error((error && error.message) || "Ошибка записи в Supabase");
  }

  // --------------------------------------------------------------------------
  // Персональная аутентификация редакторов (Имя + PIN в sessionStorage)
  // --------------------------------------------------------------------------
  getEditorPin() {
    return sessionStorage.getItem(EDITOR_PIN_SESSION_KEY) || "";
  }

  getEditorName() {
    return sessionStorage.getItem(EDITOR_NAME_SESSION_KEY) || "";
  }

  getEditors() {
    return [...(this.data.editors || [])];
  }

  isEditorMode() {
    return /^\d{4}$/.test(this.getEditorPin()) && Boolean(this.getEditorName());
  }

  isSuperEditorMode() {
    return this.isEditorMode() && sessionStorage.getItem(EDITOR_SUPER_SESSION_KEY) === "true";
  }

  async loginEditor(name, pin) {
    const cleanName = String(name || "").trim();
    const cleanPin = String(pin || "").trim();
    if (!cleanName) throw new Error("Введите имя редактора.");
    if (!/^\d{4}$/.test(cleanPin)) {
      throw new Error("PIN-код должен состоять ровно из 4 цифр.");
    }

    let res;
    try {
      const client = this._getReadClient();
      res = await client
        .from("editors")
        .select("id, name, pin, is_active, is_super_editor")
        .eq("is_active", true);
    } catch (e) {
      if (this._isNetworkError(e)) {
        this._setSyncStatus("offline");
        throw new Error("Нет соединения с базой. Проверьте интернет.");
      }
      throw e;
    }

    if (res.error) {
      if (this._isNetworkError(res.error)) {
        this._setSyncStatus("offline");
        throw new Error("Нет соединения с базой. Проверьте интернет.");
      }
      throw new Error(res.error.message || "Ошибка проверки редактора");
    }

    const matched = (res.data || []).find(
      row =>
        row &&
        row.is_active === true &&
        String(row.name || "").trim().toLowerCase() === cleanName.toLowerCase() &&
        String(row.pin || "").trim() === cleanPin
    );

    if (!matched) {
      throw new Error("Неверное имя редактора или PIN-код");
    }

    sessionStorage.setItem(EDITOR_PIN_SESSION_KEY, cleanPin);
    sessionStorage.setItem(EDITOR_NAME_SESSION_KEY, matched.name);
    sessionStorage.setItem(EDITOR_SUPER_SESSION_KEY, matched.is_super_editor === true ? "true" : "false");
    return { name: matched.name, is_super_editor: matched.is_super_editor === true };
  }

  clearEditorPin() {
    sessionStorage.removeItem(EDITOR_PIN_SESSION_KEY);
    sessionStorage.removeItem(EDITOR_NAME_SESSION_KEY);
    sessionStorage.removeItem(EDITOR_SUPER_SESSION_KEY);
  }

  isAdminMode() {
    return this.isEditorMode();
  }

  // --------------------------------------------------------------------------
  // Загрузка всех таблиц из Supabase
  // --------------------------------------------------------------------------
  async init() {
    await this.refresh();
  }

  async refresh() {
    this._setSyncStatus("saving");
    try {
      const client = this._getReadClient();
      const isSuper = this.isSuperEditorMode();
      const writeClient = isSuper ? this._getWriteClient() : null;

      const queries = [
        client.from("statuses").select("*").order("id", { ascending: true }),
        client.from("equipment_types").select("*").order("id", { ascending: true }),
        client.from("employees").select("*").order("id", { ascending: true }),
        client.from("equipment").select("*"),
        client.from("movements").select("*").order("id", { ascending: true }),
        client.from("meta").select("*"),
        client.from("editors").select("id, name, is_active").eq("is_active", true).order("id", { ascending: true })
      ];

      if (isSuper && writeClient) {
        queries.push(writeClient.from("inventories").select("*").order("id", { ascending: false }));
        queries.push(writeClient.from("inventory_items").select("*").order("id", { ascending: true }));
      }

      const results = await Promise.all(queries);
      const [stRes, typesRes, empRes, eqRes, movRes, metaRes, edRes, invRes, invItemsRes] = results;

      if (stRes.error) throw stRes.error;
      if (typesRes.error) throw typesRes.error;
      if (empRes.error) throw empRes.error;
      if (eqRes.error) throw eqRes.error;
      if (movRes.error) throw movRes.error;
      if (metaRes.error) throw metaRes.error;

      this.data = {
        statuses: stRes.data || [],
        equipment_types: typesRes.data || [],
        employees: empRes.data || [],
        equipment: eqRes.data || [],
        movements: movRes.data || [],
        editors: (!edRes.error && edRes.data) ? edRes.data : [],
        inventories: (isSuper && invRes && !invRes.error && invRes.data) ? invRes.data : [],
        inventory_items: (isSuper && invItemsRes && !invItemsRes.error && invItemsRes.data) ? invItemsRes.data : []
      };

      const nextMeta = {};
      (metaRes.data || []).forEach(row => {
        if (row && row.key) nextMeta[row.key] = row.value;
      });
      this.meta = nextMeta;

      this._setSyncStatus("synced");
    } catch (e) {
      console.error("Ошибка загрузки из Supabase:", e);
      this._setSyncStatus(this._isNetworkError(e) ? "offline" : "error");
      throw e;
    }
  }

  getMeta(key, defaultValue = null) {
    return Object.prototype.hasOwnProperty.call(this.meta, key) ? this.meta[key] : defaultValue;
  }

  async setMeta(key, value) {
    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { error, status } = await client.from("meta").upsert({ key, value }, { onConflict: "key" });
    if (error) this._handleWriteError(error, status);
    this.meta[key] = value;
    this._setSyncStatus("synced");
  }

  // --------------------------------------------------------------------------
  // Одноразовая миграция старых данных из localStorage в новые таблицы
  // --------------------------------------------------------------------------
  hasLegacyLocalData() {
    try {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return false;
      const total =
        (parsed.statuses?.length || 0) +
        (parsed.equipment_types?.length || 0) +
        (parsed.employees?.length || 0) +
        (parsed.equipment?.length || 0) +
        (parsed.movements?.length || 0);
      return total > 0;
    } catch (e) {
      return false;
    }
  }

  async _upsertAllNormalized(parsed) {
    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    let total = 0;

    if (Array.isArray(parsed.statuses) && parsed.statuses.length > 0) {
      const { error, status } = await client.from("statuses").upsert(parsed.statuses, { onConflict: "id" });
      if (error) this._handleWriteError(error, status);
      total += parsed.statuses.length;
    }

    if (Array.isArray(parsed.equipment_types) && parsed.equipment_types.length > 0) {
      const { error, status } = await client.from("equipment_types").upsert(parsed.equipment_types, { onConflict: "id" });
      if (error) this._handleWriteError(error, status);
      total += parsed.equipment_types.length;
    }

    if (Array.isArray(parsed.employees) && parsed.employees.length > 0) {
      const { error, status } = await client.from("employees").upsert(parsed.employees, { onConflict: "id" });
      if (error) this._handleWriteError(error, status);
      total += parsed.employees.length;
    }

    if (Array.isArray(parsed.equipment) && parsed.equipment.length > 0) {
      const eqRows = parsed.equipment.map(eq => ({
        serial_number: eq.serial_number,
        imei: eq.imei || null,
        equipment_type_id: Number(eq.equipment_type_id),
        status_id: Number(eq.status_id),
        warehouse_name: eq.warehouse_name !== undefined ? eq.warehouse_name : (Number(eq.status_id) === 1 ? "Основной склад" : null),
        received_date: eq.received_date || new Date().toISOString().slice(0, 10),
        current_account_number: eq.current_account_number || null,
        current_order_number: eq.current_order_number || null,
        current_employee_id: eq.current_employee_id ? Number(eq.current_employee_id) : null,
        comments: eq.comments || "",
        updated_at: new Date().toISOString()
      }));
      const { error, status } = await client.from("equipment").upsert(eqRows, { onConflict: "serial_number" });
      if (error) this._handleWriteError(error, status);
      total += eqRows.length;
    }

    if (Array.isArray(parsed.movements) && parsed.movements.length > 0) {
      const movRows = parsed.movements.map(m => ({
        id: m.id,
        equipment_sn: m.equipment_sn,
        process_type: m.process_type,
        movement_datetime: m.movement_datetime,
        from_location: m.from_location || "",
        to_location: m.to_location || "",
        employee_id: m.employee_id ? Number(m.employee_id) : null,
        account_number: m.account_number || null,
        order_number: m.order_number || null,
        has_name: m.has_name !== undefined ? Boolean(m.has_name) : true,
        has_imei: m.has_imei !== undefined ? Boolean(m.has_imei) : true,
        is_processed: m.is_processed !== undefined ? Boolean(m.is_processed) : true,
        notes: m.notes || ""
      }));
      const { error, status } = await client.from("movements").upsert(movRows, { onConflict: "id" });
      if (error) this._handleWriteError(error, status);
      total += movRows.length;
    }

    this._setSyncStatus("synced");
    return total;
  }

  async migrateLocalStorageToSupabase() {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) throw new Error("Локальные данные в localStorage не найдены.");
    const parsed = JSON.parse(raw);
    const total = await this._upsertAllNormalized(parsed);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    await this.refresh();
    return total;
  }

  // --------------------------------------------------------------------------
  // Валидаторы полей (Контроль значений)
  // --------------------------------------------------------------------------
  validateOrderNumber(orderNumber) {
    if (!orderNumber) return { valid: false, message: "Номер заказа обязателен для заполнения." };
    const clean = String(orderNumber).trim();
    const regex = /^[1-9]\d{7}$/;
    if (!regex.test(clean)) {
      return {
        valid: false,
        message: "Номер заказа должен состоять ровно из 8 цифр и начинаться не с нуля (например, 12345678)."
      };
    }
    return { valid: true, value: clean };
  }

  validateAccountNumber(accountNumber) {
    if (!accountNumber) return { valid: false, message: "Лицевой счет не должен быть пустым." };
    const clean = String(accountNumber).trim();
    if (clean.length < 1) {
      return { valid: false, message: "Лицевой счет не должен быть пустым." };
    }
    return { valid: true, value: clean };
  }

  // --------------------------------------------------------------------------
  // Экспорт / Импорт / Резервное копирование
  // --------------------------------------------------------------------------
  exportBackupJSON() {
    const jsonStr = JSON.stringify(this.data, null, 2);
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const dateStr = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `inventory_backup_${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async importBackupJSON(jsonText) {
    try {
      const parsed = JSON.parse(jsonText);
      if (!parsed.statuses || !parsed.equipment_types || !parsed.equipment) {
        throw new Error("Неверная структура резервной копии базы данных.");
      }
      await this._upsertAllNormalized(parsed);
      await this.refresh();
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  exportCSV(type = "equipment") {
    let rows = [];
    let filename = "";

    if (type === "equipment") {
      filename = `equipment_warehouse_${new Date().toISOString().slice(0, 10)}.csv`;
      rows.push(["Серийный номер (SN)", "IMEI", "Наименование ТМЦ", "Оператор", "Статус", "Склад", "Дата оприходования", "Документ поступления", "Дата документа", "Track & Trace", "Лицевой счет", "Номер заказа", "Ответственный сотрудник", "Комментарии", "Последнее обновление"]);
      const list = this.getEquipmentWithDetails();
      list.forEach(item => {
        rows.push([
          `"${item.serial_number || ""}"`,
          `"${item.imei || ""}"`,
          `"${item.type_name || ""}"`,
          `"${item.operator || ""}"`,
          `"${item.status_name || ""}"`,
          `"${item.warehouse_name || ""}"`,
          `"${item.received_date || ""}"`,
          `"${item.receipt_doc_number || ""}"`,
          `"${item.receipt_doc_date || ""}"`,
          item.in_track_trace ? "Да" : "Нет",
          `"${item.current_account_number || ""}"`,
          `"${item.current_order_number || ""}"`,
          `"${item.employee_name || ""}"`,
          `"${(item.comments || "").replace(/"/g, '""')}"`,
          `"${item.updated_at || ""}"`
        ]);
      });
    } else if (type === "movements") {
      filename = `movements_archive_${new Date().toISOString().slice(0, 10)}.csv`;
      rows.push(["ID", "SN Оборудования", "Наименование ТМЦ", "Операция", "Дата и время", "Откуда", "Куда / Кому", "Track & Trace", "Сотрудник / Инициатор", "Кем проведено", "Лицевой счет", "Номер заказа", "Отработано", "Примечание"]);
      const list = this.getMovementsWithDetails();
      list.forEach(m => {
        rows.push([
          m.id,
          `"${m.equipment_sn || ""}"`,
          `"${m.type_name || ""}"`,
          `"${m.process_type || ""}"`,
          `"${m.movement_datetime || ""}"`,
          `"${m.from_location || ""}"`,
          `"${m.to_location || ""}"`,
          m.in_track_trace ? "Да" : "Нет",
          `"${m.employee_name || ""}"`,
          `"${m.created_by || ""}"`,
          `"${m.account_number || ""}"`,
          `"${m.order_number || ""}"`,
          m.is_processed ? "Отработано" : "В работе",
          `"${(m.notes || "").replace(/"/g, '""')}"`
        ]);
      });
    }

    const csvContent = "\uFEFF" + rows.map(e => e.join(";")).join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // --------------------------------------------------------------------------
  // Справочник: Статусы
  // --------------------------------------------------------------------------
  getStatuses() {
    return [...this.data.statuses];
  }

  getStatusById(id) {
    return this.data.statuses.find(s => Number(s.id) === Number(id)) || null;
  }

  getStatusByName(name) {
    if (!name) return null;
    const lower = name.trim().toLowerCase();
    return this.data.statuses.find(s => s.name.toLowerCase() === lower) || null;
  }

  async addStatus(name, color = "#6366F1") {
    const trimmed = name ? name.trim() : "";
    if (!trimmed) throw new Error("Название статуса не может быть пустым.");
    const exists = this.data.statuses.some(s => s.name.toLowerCase() === trimmed.toLowerCase());
    if (exists) throw new Error(`Статус «${trimmed}» уже существует в справочнике.`);

    const hex = color.startsWith("#") ? color : "#6366F1";
    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { data, error, status } = await client
      .from("statuses")
      .insert({ name: trimmed, color: hex, bg: `${hex}20`, text: hex })
      .select()
      .single();

    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    this.data.statuses.push(data);
    return data;
  }

  async updateStatus(id, updateData) {
    const statusObj = this.getStatusById(id);
    if (!statusObj) throw new Error("Статус не найден.");

    const payload = {};
    if (updateData.name !== undefined) {
      const trimmed = updateData.name.trim();
      if (!trimmed) throw new Error("Название статуса не может быть пустым.");
      payload.name = trimmed;
    }
    if (updateData.color !== undefined) {
      const hex = updateData.color.startsWith("#") ? updateData.color : "#6366F1";
      payload.color = hex;
      payload.bg = `${hex}20`;
      payload.text = hex;
    }

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { data, error, status } = await client
      .from("statuses")
      .update(payload)
      .eq("id", Number(id))
      .select()
      .single();

    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    Object.assign(statusObj, data);
    return statusObj;
  }

  async deleteStatus(id) {
    const numId = Number(id);
    const index = this.data.statuses.findIndex(s => Number(s.id) === numId);
    if (index === -1) throw new Error("Статус не найден.");

    const count = this.data.equipment.filter(e => Number(e.status_id) === numId).length;
    if (count > 0) {
      throw new Error(`Нельзя удалить статус «${this.data.statuses[index].name}»: к нему привязано ${count} шт. оборудования!`);
    }

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { error, status } = await client.from("statuses").delete().eq("id", numId);
    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    this.data.statuses.splice(index, 1);
    return true;
  }

  // --------------------------------------------------------------------------
  // Справочник: Сотрудники
  // --------------------------------------------------------------------------
  getEmployees(includeArchived = true) {
    if (includeArchived) return [...this.data.employees];
    return this.data.employees.filter(e => e.status === "active");
  }

  getEmployeeById(id) {
    return this.data.employees.find(e => Number(e.id) === Number(id)) || null;
  }

  async addEmployee(fullName) {
    const trimmed = fullName ? fullName.trim() : "";
    if (!trimmed) throw new Error("ФИО сотрудника не может быть пустым.");

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { data, error, status } = await client
      .from("employees")
      .insert({
        full_name: trimmed,
        status: "active",
        created_at: new Date().toISOString().slice(0, 10)
      })
      .select()
      .single();

    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    this.data.employees.push(data);
    return data;
  }

  async updateEmployee(id, updateData) {
    const emp = this.getEmployeeById(id);
    if (!emp) throw new Error("Сотрудник не найден.");

    const payload = {};
    if (updateData.full_name !== undefined) {
      const trimmed = updateData.full_name.trim();
      if (!trimmed) throw new Error("ФИО сотрудника не может быть пустым.");
      payload.full_name = trimmed;
    }
    if (updateData.status !== undefined) payload.status = updateData.status;

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { data, error, status } = await client
      .from("employees")
      .update(payload)
      .eq("id", Number(id))
      .select()
      .single();

    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    Object.assign(emp, data);
    return emp;
  }

  async deleteEmployee(id) {
    const numId = Number(id);
    const index = this.data.employees.findIndex(e => Number(e.id) === numId);
    if (index === -1) throw new Error("Сотрудник не найден.");

    const held = this.data.equipment.filter(e => Number(e.current_employee_id) === numId);
    if (held.length > 0) {
      throw new Error(`Нельзя удалить сотрудника: за ним числится ${held.length} шт. оборудования! Сначала оформите возврат оборудования.`);
    }

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { error, status } = await client.from("employees").delete().eq("id", numId);
    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    this.data.employees.splice(index, 1);
    return true;
  }

  async toggleEmployeeArchive(id) {
    const emp = this.getEmployeeById(id);
    if (!emp) throw new Error("Сотрудник не найден.");
    const newStatus = emp.status === "active" ? "archived" : "active";
    return await this.updateEmployee(id, { status: newStatus });
  }

  // --------------------------------------------------------------------------
  // Справочник: Модели оборудования (equipment_types)
  // --------------------------------------------------------------------------
  getEquipmentTypes() {
    return [...this.data.equipment_types];
  }

  getEquipmentTypeById(id) {
    return this.data.equipment_types.find(t => Number(t.id) === Number(id)) || null;
  }

  async addEquipmentType(name) {
    const trimmed = name ? name.trim() : "";
    if (!trimmed) throw new Error("Наименование типа оборудования не может быть пустым.");
    const exists = this.data.equipment_types.some(t => t.name.toLowerCase() === trimmed.toLowerCase());
    if (exists) throw new Error(`Тип оборудования «${trimmed}» уже существует.`);

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { data, error, status } = await client
      .from("equipment_types")
      .insert({ name: trimmed })
      .select()
      .single();

    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    this.data.equipment_types.push(data);
    return data;
  }

  async updateEquipmentType(id, name) {
    const item = this.getEquipmentTypeById(id);
    if (!item) throw new Error("Тип оборудования не найден.");
    const trimmed = name ? name.trim() : "";
    if (!trimmed) throw new Error("Наименование не может быть пустым.");

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { data, error, status } = await client
      .from("equipment_types")
      .update({ name: trimmed })
      .eq("id", Number(id))
      .select()
      .single();

    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    item.name = data.name;
    return item;
  }

  async deleteEquipmentType(id) {
    const numId = Number(id);
    const index = this.data.equipment_types.findIndex(t => Number(t.id) === numId);
    if (index === -1) throw new Error("Тип оборудования не найден.");

    const count = this.data.equipment.filter(e => Number(e.equipment_type_id) === numId).length;
    if (count > 0) {
      throw new Error(`Нельзя удалить тип «${this.data.equipment_types[index].name}»: в базе зарегистрировано ${count} шт. этого типа!`);
    }

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { error, status } = await client.from("equipment_types").delete().eq("id", numId);
    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    this.data.equipment_types.splice(index, 1);
    return true;
  }

  // --------------------------------------------------------------------------
  // Реестр оборудования (equipment)
  // --------------------------------------------------------------------------
  getEquipmentList() {
    return [...this.data.equipment];
  }

  getEquipmentBySN(sn) {
    if (!sn) return null;
    const cleanSn = String(sn).trim();
    return this.data.equipment.find(e => e.serial_number.toLowerCase() === cleanSn.toLowerCase()) || null;
  }

  findEquipmentByCode(code) {
    if (!code) return null;
    const clean = String(code).trim().toLowerCase();
    return (
      this.data.equipment.find(e => e.serial_number.toLowerCase() === clean) ||
      this.data.equipment.find(e => e.imei && e.imei.trim().toLowerCase() === clean) ||
      null
    );
  }

  getEquipmentWithDetails() {
    return this.data.equipment.map(eq => {
      const type = this.getEquipmentTypeById(eq.equipment_type_id);
      const status = this.getStatusById(eq.status_id);
      const employee = eq.current_employee_id ? this.getEmployeeById(eq.current_employee_id) : null;
      return {
        ...eq,
        type_name: type ? type.name : "Не указан",
        status_name: status ? status.name : "Неизвестно",
        status_color: status ? status.color : "#6B7280",
        status_bg: status ? status.bg : "#F3F4F6",
        status_text: status ? status.text : "#374151",
        employee_name: employee ? employee.full_name : "—"
      };
    });
  }

  _describeCurrentLocation(eq) {
    if (!eq) return "Неизвестно";
    if (eq.current_employee_id) {
      const emp = this.getEmployeeById(eq.current_employee_id);
      return `Сотрудник: ${emp ? emp.full_name : `#${eq.current_employee_id}`}`;
    }
    if (eq.current_account_number) {
      return `Абонент (Л/С ${eq.current_account_number})`;
    }
    if (eq.warehouse_name) {
      return `Склад: ${eq.warehouse_name}`;
    }
    const st = this.getStatusById(eq.status_id);
    return st ? st.name : "Склад";
  }

  formatMovementDatetime(val) {
    const raw = String(val || "").trim();
    if (!raw) {
      const now = new Date();
      const pad = n => String(n).padStart(2, "0");
      return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    }
    return raw.replace("T", " ").slice(0, 16);
  }

  async addEquipment(record, createMovement = true, movementNotes = "") {
    const sn = (record.serial_number || "").trim();
    if (!sn) throw new Error("Серийный номер (SN) обязателен для заполнения.");

    const existing = this.getEquipmentBySN(sn);
    if (existing) {
      throw new Error(`Оборудование с серийным номером «${sn}» уже зарегистрировано в базе!`);
    }

    const typeId = Number(record.equipment_type_id);
    if (!typeId || !this.getEquipmentTypeById(typeId)) {
      throw new Error("Необходимо выбрать корректное наименование оборудования.");
    }

    const statusId = Number(record.status_id) || 1;
    const statusObj = this.getStatusById(statusId);
    const isSubscriberStatus = statusObj && statusObj.name.toLowerCase() === "у абонента";

    let accountNumber = record.current_account_number ? String(record.current_account_number).trim() : null;
    let orderDate = record.order_date ? String(record.order_date).trim() : null;
    let orderNumber = record.current_order_number ? String(record.current_order_number).trim() : null;

    if (isSubscriberStatus) {
      const accVal = this.validateAccountNumber(accountNumber);
      if (!accVal.valid) throw new Error(accVal.message);
      accountNumber = accVal.value;
      if (!orderDate) throw new Error("Укажите дату заказа для статуса «у абонента».");
      if (orderNumber) {
        const ordVal = this.validateOrderNumber(orderNumber);
        if (!ordVal.valid) throw new Error(ordVal.message);
        orderNumber = ordVal.value;
      }
    }

    const imei = record.imei ? String(record.imei).trim() : null;
    const operator = record.operator ? String(record.operator).trim() : null;
    const receivedDate = record.received_date || new Date().toISOString().slice(0, 10);
    const receiptDocNumber = record.receipt_doc_number ? String(record.receipt_doc_number).trim() : null;
    const receiptDocDate = record.receipt_doc_date ? String(record.receipt_doc_date).trim() : null;
    const inTrackTrace = Boolean(record.in_track_trace);
    const warehouseName = isSubscriberStatus ? null : (record.warehouse_name || "Основной склад").trim();
    const comments = (movementNotes || record.comments || "").trim();
    const createdBy = this.getEditorName() || null;

    this._setSyncStatus("saving");
    const client = this._getWriteClient();

    let eqRes;
    try {
      eqRes = await client
        .from("equipment")
        .insert({
          serial_number: sn,
          imei: imei || null,
          equipment_type_id: typeId,
          operator: operator || null,
          status_id: statusId,
          warehouse_name: warehouseName,
          received_date: receivedDate,
          receipt_doc_number: receiptDocNumber || null,
          receipt_doc_date: receiptDocDate || null,
          in_track_trace: inTrackTrace,
          current_account_number: accountNumber,
          order_date: orderDate,
          current_order_number: orderNumber,
          current_employee_id: record.current_employee_id ? Number(record.current_employee_id) : null,
          comments: comments,
          updated_at: new Date().toISOString()
        })
        .select()
        .single();
    } catch (e) {
      this._handleWriteError(e);
    }

    if (eqRes.error) this._handleWriteError(eqRes.error, eqRes.status);
    this.data.equipment.push(eqRes.data);

    if (createMovement) {
      const docPart = receiptDocNumber ? ` (док. ${receiptDocNumber}${receiptDocDate ? ` от ${receiptDocDate}` : ""})` : "";
      const movDt = isSubscriberStatus && orderDate ? `${orderDate} 10:00` : `${receivedDate} 10:00`;
      let movRes;
      try {
        movRes = await client
          .from("movements")
          .insert({
            equipment_sn: sn,
            process_type: isSubscriberStatus ? "Установка (при вводе)" : "Ввод в эксплуатацию",
            movement_datetime: movDt,
            from_location: "Поступление / Поставщик",
            to_location: isSubscriberStatus ? `Абонент (Л/С ${accountNumber})` : `Склад: ${warehouseName}`,
            employee_id: null,
            created_by: createdBy,
            account_number: accountNumber,
            order_number: orderNumber,
            has_name: true,
            has_imei: Boolean(imei),
            in_track_trace: inTrackTrace,
            is_processed: true,
            notes: (comments || "Первичное оприходование в систему") + docPart
          })
          .select()
          .single();
      } catch (e) {
        this._handleWriteError(e);
      }

      if (movRes.error) this._handleWriteError(movRes.error, movRes.status);
      this.data.movements.push(movRes.data);
    }

    this._setSyncStatus("synced");
    return eqRes.data;
  }

  async addEquipmentBatch(sharedRecord, items, movementNotes = "") {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error("Добавьте хотя бы одну позицию с серийным номером.");
    }

    const typeId = Number(sharedRecord.equipment_type_id);
    if (!typeId || !this.getEquipmentTypeById(typeId)) {
      throw new Error("Необходимо выбрать корректное наименование оборудования.");
    }

    const statusId = Number(sharedRecord.status_id) || 1;
    const statusObj = this.getStatusById(statusId);
    const isSubscriberStatus = statusObj && statusObj.name.toLowerCase() === "у абонента";
    const defaultOrderDate = sharedRecord.order_date ? String(sharedRecord.order_date).trim() : new Date().toISOString().slice(0, 10);
    let sharedOrderNumber = sharedRecord.current_order_number ? String(sharedRecord.current_order_number).trim() : null;
    if (isSubscriberStatus && sharedOrderNumber) {
      const ordVal = this.validateOrderNumber(sharedOrderNumber);
      if (!ordVal.valid) throw new Error(ordVal.message);
      sharedOrderNumber = ordVal.value;
    }

    const seenInBatch = new Set();
    const cleanItems = [];

    for (let i = 0; i < items.length; i++) {
      const sn = String(items[i].serial_number || "").trim();
      const imei = items[i].imei ? String(items[i].imei).trim() : null;
      let acc = items[i].account_number ? String(items[i].account_number).trim() : null;
      let oDate = items[i].order_date ? String(items[i].order_date).trim() : defaultOrderDate;

      if (!sn) {
        throw new Error(`Строка #${i + 1}: серийный номер не может быть пустым.`);
      }
      if (isSubscriberStatus) {
        const accVal = this.validateAccountNumber(acc);
        if (!accVal.valid) throw new Error(`Строка #${i + 1} (${sn}): ${accVal.message}`);
        acc = accVal.value;
        if (!oDate) throw new Error(`Строка #${i + 1} (${sn}): укажите дату заказа.`);
      } else {
        acc = null;
        oDate = null;
      }

      const lower = sn.toLowerCase();
      if (seenInBatch.has(lower)) {
        throw new Error(`Дубликат серийного номера «${sn}» внутри партии!`);
      }
      if (this.getEquipmentBySN(sn)) {
        throw new Error(`Оборудование с серийным номером «${sn}» уже существует в базе!`);
      }
      seenInBatch.add(lower);
      cleanItems.push({ serial_number: sn, imei: imei || null, account_number: acc, order_date: oDate });
    }

    const operator = sharedRecord.operator ? String(sharedRecord.operator).trim() : null;
    const receivedDate = sharedRecord.received_date || new Date().toISOString().slice(0, 10);
    const receiptDocNumber = sharedRecord.receipt_doc_number ? String(sharedRecord.receipt_doc_number).trim() : null;
    const receiptDocDate = sharedRecord.receipt_doc_date ? String(sharedRecord.receipt_doc_date).trim() : null;
    const inTrackTrace = Boolean(sharedRecord.in_track_trace);
    const warehouseName = isSubscriberStatus ? null : (sharedRecord.warehouse_name || "Основной склад").trim();
    const comments = (movementNotes || sharedRecord.comments || "").trim();
    const createdBy = this.getEditorName() || null;
    const nowIso = new Date().toISOString();
    const docPart = receiptDocNumber ? ` (док. ${receiptDocNumber}${receiptDocDate ? ` от ${receiptDocDate}` : ""})` : "";

    const eqPayloads = cleanItems.map(item => ({
      serial_number: item.serial_number,
      imei: item.imei,
      equipment_type_id: typeId,
      operator: operator || null,
      status_id: statusId,
      warehouse_name: warehouseName,
      received_date: receivedDate,
      receipt_doc_number: receiptDocNumber || null,
      receipt_doc_date: receiptDocDate || null,
      in_track_trace: inTrackTrace,
      current_account_number: item.account_number,
      order_date: item.order_date,
      current_order_number: isSubscriberStatus ? sharedOrderNumber : null,
      current_employee_id: null,
      comments: comments,
      updated_at: nowIso
    }));

    const movPayloads = cleanItems.map(item => ({
      equipment_sn: item.serial_number,
      process_type: isSubscriberStatus ? "Установка (партия)" : "Ввод в эксплуатацию",
      movement_datetime: isSubscriberStatus && item.order_date ? `${item.order_date} 10:00` : `${receivedDate} 10:00`,
      from_location: "Поступление / Поставщик",
      to_location: isSubscriberStatus ? `Абонент (Л/С ${item.account_number})` : `Склад: ${warehouseName}`,
      employee_id: null,
      created_by: createdBy,
      account_number: item.account_number,
      order_number: isSubscriberStatus ? sharedOrderNumber : null,
      has_name: true,
      has_imei: Boolean(item.imei),
      in_track_trace: inTrackTrace,
      is_processed: true,
      notes: (comments || (isSubscriberStatus ? "Массовый ввод (у абонента)" : "Массовый приход партии")) + docPart
    }));

    this._setSyncStatus("saving");
    const client = this._getWriteClient();

    let eqRes;
    try {
      eqRes = await client.from("equipment").insert(eqPayloads).select();
    } catch (e) {
      this._handleWriteError(e);
    }
    if (eqRes.error) this._handleWriteError(eqRes.error, eqRes.status);

    let movRes;
    try {
      movRes = await client.from("movements").insert(movPayloads).select();
    } catch (e) {
      this._handleWriteError(e);
    }
    if (movRes.error) this._handleWriteError(movRes.error, movRes.status);

    this._setSyncStatus("synced");
    this.data.equipment.push(...(eqRes.data || []));
    this.data.movements.push(...(movRes.data || []));
    return eqRes.data || [];
  }

  async updateEquipmentFull(sn, payload) {
    if (!this.isSuperEditorMode()) {
      throw new Error("Недостаточно прав: редактирование карточки доступно только Супер-редактору.");
    }
    const eq = this.getEquipmentBySN(sn);
    if (!eq) throw new Error(`Оборудование ${sn} не найдено.`);

    const orderNum = payload.current_order_number ? String(payload.current_order_number).trim() : null;
    if (orderNum) {
      const ordVal = this.validateOrderNumber(orderNum);
      if (!ordVal.valid) throw new Error(ordVal.message);
    }

    const updateObj = {
      equipment_type_id: Number(payload.equipment_type_id) || eq.equipment_type_id,
      imei: payload.imei ? String(payload.imei).trim() : null,
      operator: payload.operator ? String(payload.operator).trim() : null,
      status_id: Number(payload.status_id) || eq.status_id,
      warehouse_name: payload.warehouse_name ? String(payload.warehouse_name).trim() : null,
      current_employee_id: payload.current_employee_id ? Number(payload.current_employee_id) : null,
      current_account_number: payload.current_account_number ? String(payload.current_account_number).trim() : null,
      current_order_number: orderNum,
      order_date: payload.order_date ? String(payload.order_date).trim() : null,
      receipt_doc_number: payload.receipt_doc_number ? String(payload.receipt_doc_number).trim() : null,
      receipt_doc_date: payload.receipt_doc_date ? String(payload.receipt_doc_date).trim() : null,
      in_track_trace: Boolean(payload.in_track_trace),
      comments: payload.comments !== undefined ? String(payload.comments).trim() : eq.comments,
      updated_at: new Date().toISOString()
    };

    const fromLoc = this._describeCurrentLocation(eq);
    this._setSyncStatus("saving");
    const client = this._getWriteClient();

    let eqRes;
    try {
      eqRes = await client
        .from("equipment")
        .update(updateObj)
        .eq("serial_number", eq.serial_number)
        .select()
        .single();
    } catch (e) {
      this._handleWriteError(e);
    }
    if (eqRes.error) this._handleWriteError(eqRes.error, eqRes.status);

    Object.assign(eq, eqRes.data);
    const toLoc = this._describeCurrentLocation(eq);

    let movRes;
    try {
      movRes = await client
        .from("movements")
        .insert({
          equipment_sn: eq.serial_number,
          process_type: "Корректировка карточки",
          movement_datetime: this.formatMovementDatetime(),
          from_location: fromLoc,
          to_location: toLoc,
          employee_id: eq.current_employee_id,
          created_by: this.getEditorName() || null,
          account_number: eq.current_account_number,
          order_number: eq.current_order_number,
          has_name: true,
          has_imei: Boolean(eq.imei),
          in_track_trace: Boolean(eq.in_track_trace),
          is_processed: true,
          notes: payload.audit_note || `Редактирование карточки супер-редактором (${updateObj.comments || "без комментария"})`
        })
        .select()
        .single();
    } catch (e) {
      this._handleWriteError(e);
    }
    if (movRes.error) this._handleWriteError(movRes.error, movRes.status);
    this.data.movements.push(movRes.data);

    this._setSyncStatus("synced");
    return eq;
  }

  async updateEquipmentOperator(sn, operatorValue) {
    const eq = this.getEquipmentBySN(sn);
    if (!eq) throw new Error(`Оборудование ${sn} не найдено.`);
    const cleanOp = operatorValue ? String(operatorValue).trim() : null;

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    let res;
    try {
      res = await client
        .from("equipment")
        .update({
          operator: cleanOp || null,
          updated_at: new Date().toISOString()
        })
        .eq("serial_number", eq.serial_number)
        .select()
        .single();
    } catch (e) {
      this._handleWriteError(e);
    }
    if (res.error) this._handleWriteError(res.error, res.status);
    this._setSyncStatus("synced");
    Object.assign(eq, res.data);
    return eq;
  }

  async deleteEquipment(sn) {
    const index = this.data.equipment.findIndex(e => e.serial_number.toLowerCase() === sn.toLowerCase());
    if (index === -1) throw new Error("Оборудование не найдено.");
    const realSn = this.data.equipment[index].serial_number;

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { error, status } = await client.from("equipment").delete().eq("serial_number", realSn);
    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");

    this.data.equipment.splice(index, 1);
    this.data.movements = this.data.movements.filter(m => m.equipment_sn !== realSn);
  }

  // --------------------------------------------------------------------------
  // Журнал перемещений (movements)
  // --------------------------------------------------------------------------
  getMovements() {
    return [...this.data.movements].sort((a, b) => Number(b.id) - Number(a.id));
  }

  getMovementsWithDetails() {
    return this.getMovements().map(m => {
      const eq = this.getEquipmentBySN(m.equipment_sn);
      const type = eq ? this.getEquipmentTypeById(eq.equipment_type_id) : null;
      const emp = m.employee_id ? this.getEmployeeById(m.employee_id) : null;
      return {
        ...m,
        type_name: type ? type.name : "—",
        employee_name: emp ? emp.full_name : "—"
      };
    });
  }

  getMovementsByEquipment(sn) {
    return this.getMovementsWithDetails().filter(m => m.equipment_sn.toLowerCase() === sn.toLowerCase());
  }

  async toggleMovementProcessed(id) {
    const movement = this.data.movements.find(m => Number(m.id) === Number(id));
    if (!movement) throw new Error("Запись перемещения не найдена.");

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { data, error, status } = await client
      .from("movements")
      .update({ is_processed: !movement.is_processed })
      .eq("id", Number(id))
      .select()
      .single();

    if (error) this._handleWriteError(error, status);
    this._setSyncStatus("synced");
    movement.is_processed = data.is_processed;
    return movement;
  }

  // --------------------------------------------------------------------------
  // Бизнес-логика выполнения операционных форм (с логированием маршрута)
  // --------------------------------------------------------------------------
  async performIssue(data) {
    const { serial_number, employee_id, datetime, notes, transfer_type, in_track_trace } = data;
    const eq = this.findEquipmentByCode(serial_number);
    if (!eq) throw new Error(`Оборудование ${serial_number} не найдено.`);

    const isFullTransfer = transfer_type === "Полная передача";
    const emp = employee_id ? this.getEmployeeById(employee_id) : null;
    if (!isFullTransfer && !emp) {
      throw new Error("Сотрудник не выбран или не найден.");
    }

    const fromLocation = this._describeCurrentLocation(eq);
    const cleanNotes = (notes || "").trim();
    const trackTraceFlag = Boolean(in_track_trace);

    let targetStatus = null;
    let toLocation = "";
    let processType = "Выдача";
    let nextEmployeeId = null;

    if (isFullTransfer) {
      targetStatus = this.getStatusByName("полная передача");
      if (!targetStatus) {
        targetStatus = await this.addStatus("полная передача", "#8B5CF6");
      }
      processType = "Полная передача";
      toLocation = emp ? `Полная передача (${emp.full_name})` : "Полная передача";
      nextEmployeeId = null;
    } else {
      targetStatus = this.getStatusByName("выдано сотруднику") || { id: 3 };
      processType = "Выдача";
      toLocation = `Сотрудник: ${emp.full_name}`;
      nextEmployeeId = emp.id;
    }

    this._setSyncStatus("saving");
    const client = this._getWriteClient();

    const { data: eqData, error: eqErr, status: eqStatus } = await client
      .from("equipment")
      .update({
        status_id: targetStatus.id,
        current_employee_id: nextEmployeeId,
        warehouse_name: null,
        current_account_number: null,
        current_order_number: null,
        in_track_trace: trackTraceFlag,
        comments: cleanNotes || eq.comments || "",
        updated_at: new Date().toISOString()
      })
      .eq("serial_number", eq.serial_number)
      .select()
      .single();

    if (eqErr) this._handleWriteError(eqErr, eqStatus);

    const { data: movData, error: movErr, status: movStatus } = await client
      .from("movements")
      .insert({
        equipment_sn: eq.serial_number,
        process_type: processType,
        movement_datetime: this.formatMovementDatetime(datetime),
        from_location: fromLocation,
        to_location: toLocation,
        employee_id: emp ? emp.id : null,
        created_by: this.getEditorName() || null,
        account_number: null,
        order_number: null,
        has_name: true,
        has_imei: Boolean(eq.imei),
        in_track_trace: trackTraceFlag,
        is_processed: true,
        notes: cleanNotes || (isFullTransfer ? toLocation : `Выдано сотруднику ${emp.full_name}`)
      })
      .select()
      .single();

    if (movErr) this._handleWriteError(movErr, movStatus);

    this._setSyncStatus("synced");
    Object.assign(eq, eqData);
    this.data.movements.push(movData);
    return { success: true };
  }

  async performInstall(data) {
    const {
      serial_number,
      datetime,
      account_number,
      order_number,
      employee_id,
      has_name,
      has_imei,
      enrich_type_id,
      enrich_imei,
      notes
    } = data;

    const eq = this.findEquipmentByCode(serial_number);
    if (!eq) throw new Error(`Оборудование ${serial_number} не найдено.`);

    const accValidation = this.validateAccountNumber(account_number);
    if (!accValidation.valid) throw new Error(accValidation.message);

    const ordValidation = this.validateOrderNumber(order_number);
    if (!ordValidation.valid) throw new Error(ordValidation.message);

    const fromLocation = this._describeCurrentLocation(eq);
    const toLocation = `Абонент (Л/С ${accValidation.value})`;
    const statusInstalled = this.getStatusByName("у абонента") || { id: 2 };
    const cleanNotes = (notes || "").trim();
    const nextImei = enrich_imei ? String(enrich_imei).trim() : eq.imei;

    this._setSyncStatus("saving");
    const client = this._getWriteClient();

    const { data: eqData, error: eqErr, status: eqStatus } = await client
      .from("equipment")
      .update({
        status_id: statusInstalled.id,
        current_account_number: accValidation.value,
        current_order_number: ordValidation.value,
        current_employee_id: null,
        warehouse_name: null,
        equipment_type_id: enrich_type_id ? Number(enrich_type_id) : eq.equipment_type_id,
        imei: nextImei,
        comments: cleanNotes || eq.comments || "",
        updated_at: new Date().toISOString()
      })
      .eq("serial_number", eq.serial_number)
      .select()
      .single();

    if (eqErr) this._handleWriteError(eqErr, eqStatus);

    const { data: movData, error: movErr, status: movStatus } = await client
      .from("movements")
      .insert({
        equipment_sn: eq.serial_number,
        process_type: "Установка",
        movement_datetime: this.formatMovementDatetime(datetime),
        from_location: fromLocation,
        to_location: toLocation,
        employee_id: employee_id ? Number(employee_id) : null,
        created_by: this.getEditorName() || null,
        account_number: accValidation.value,
        order_number: ordValidation.value,
        has_name: has_name !== undefined ? Boolean(has_name) : true,
        has_imei: has_imei !== undefined ? Boolean(has_imei) : Boolean(nextImei),
        is_processed: true,
        notes: cleanNotes || `Установка на л/с ${accValidation.value}, заказ ${ordValidation.value}`
      })
      .select()
      .single();

    if (movErr) this._handleWriteError(movErr, movStatus);

    this._setSyncStatus("synced");
    Object.assign(eq, eqData);
    this.data.movements.push(movData);
    return { success: true };
  }

  async performReturnOrWriteOff(data) {
    const {
      serial_number,
      process_type,
      datetime,
      employee_id,
      account_number,
      order_number,
      warehouse_name,
      has_name,
      has_imei,
      enrich_type_id,
      enrich_imei,
      notes
    } = data;

    const eq = this.findEquipmentByCode(serial_number);
    if (!eq) throw new Error(`Оборудование ${serial_number} не найдено.`);

    let targetStatusName = "на складе";
    let clearAccount = true;
    const targetWarehouse = (warehouse_name || "Основной склад").trim();

    if (process_type === "ДЗ") {
      const accToCheck = account_number || eq.current_account_number;
      if (!accToCheck || !accToCheck.trim()) {
        throw new Error("Для операции «ДЗ» необходимо указать лицевой счет должника!");
      }
    }

    let validOrder = null;
    if (order_number && order_number.trim()) {
      const ordValidation = this.validateOrderNumber(order_number);
      if (!ordValidation.valid) throw new Error(ordValidation.message);
      validOrder = ordValidation.value;
    }

    const fromLocation = this._describeCurrentLocation(eq);
    let toLocation = `Склад: ${targetWarehouse}`;
    let nextWarehouse = targetWarehouse;

    switch (process_type) {
      case "Снятие":
      case "перемещение с др складов":
        targetStatusName = "на складе";
        clearAccount = true;
        toLocation = `Склад: ${targetWarehouse}`;
        nextWarehouse = targetWarehouse;
        break;
      case "Списание":
        targetStatusName = "списано";
        clearAccount = true;
        toLocation = "Списано";
        nextWarehouse = null;
        break;
      case "ДЗ":
        targetStatusName = "ДЗ";
        clearAccount = false;
        toLocation = `ДЗ (Л/С ${account_number || eq.current_account_number})`;
        nextWarehouse = null;
        break;
      case "вывести из склада":
        targetStatusName = "к поиску";
        clearAccount = false;
        toLocation = "К поиску";
        nextWarehouse = null;
        break;
      default:
        targetStatusName = "на складе";
    }

    const statusObj = this.getStatusByName(targetStatusName) || { id: 1 };
    const cleanNotes = (notes || "").trim();
    const nextImei = enrich_imei ? String(enrich_imei).trim() : eq.imei;

    this._setSyncStatus("saving");
    const client = this._getWriteClient();

    const { data: eqData, error: eqErr, status: eqStatus } = await client
      .from("equipment")
      .update({
        status_id: statusObj.id,
        current_employee_id: null,
        warehouse_name: nextWarehouse,
        current_account_number: clearAccount
          ? null
          : (account_number ? String(account_number).trim() : eq.current_account_number),
        current_order_number: clearAccount
          ? null
          : (validOrder || (order_number ? String(order_number).trim() : eq.current_order_number)),
        equipment_type_id: enrich_type_id ? Number(enrich_type_id) : eq.equipment_type_id,
        imei: nextImei,
        comments: cleanNotes || eq.comments || "",
        updated_at: new Date().toISOString()
      })
      .eq("serial_number", eq.serial_number)
      .select()
      .single();

    if (eqErr) this._handleWriteError(eqErr, eqStatus);

    const { data: movData, error: movErr, status: movStatus } = await client
      .from("movements")
      .insert({
        equipment_sn: eq.serial_number,
        process_type: process_type,
        movement_datetime: this.formatMovementDatetime(datetime),
        from_location: fromLocation,
        to_location: toLocation,
        employee_id: employee_id ? Number(employee_id) : null,
        created_by: this.getEditorName() || null,
        account_number: account_number || eq.current_account_number || null,
        order_number: validOrder || order_number || eq.current_order_number || null,
        has_name: has_name !== undefined ? Boolean(has_name) : true,
        has_imei: has_imei !== undefined ? Boolean(has_imei) : Boolean(nextImei),
        is_processed: true,
        notes: cleanNotes || `Операция: ${process_type}`
      })
      .select()
      .single();

    if (movErr) this._handleWriteError(movErr, movStatus);

    this._setSyncStatus("synced");
    Object.assign(eq, eqData);
    this.data.movements.push(movData);
    return { success: true };
  }

  // --------------------------------------------------------------------------
  // Инвентаризация (строго для Супер-редактора)
  // --------------------------------------------------------------------------
  async refreshInventories() {
    if (!this.isSuperEditorMode()) {
      this.data.inventories = [];
      this.data.inventory_items = [];
      return;
    }
    const client = this._getWriteClient();
    const [invRes, itemRes] = await Promise.all([
      client.from("inventories").select("*").order("created_at", { ascending: false }),
      client.from("inventory_items").select("*").order("id", { ascending: true })
    ]);
    if (!invRes.error) this.data.inventories = invRes.data || [];
    if (!itemRes.error) this.data.inventory_items = itemRes.data || [];
  }

  getInventories() {
    return [...(this.data.inventories || [])];
  }

  getInventoryItems(inventoryId) {
    return (this.data.inventory_items || []).filter(it => Number(it.inventory_id) === Number(inventoryId));
  }

  async createInventory(title) {
    if (!this.isSuperEditorMode()) throw new Error("Доступно только Супер-редактору.");
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) throw new Error("Введите название инвентаризации.");

    const activeEquipment = this.getEquipmentWithDetails().filter(eq => {
      const s = (eq.status_name || "").toLowerCase();
      return s !== "списано" && s !== "полная передача";
    });
    if (activeEquipment.length === 0) {
      throw new Error("Нет активного оборудования для проведения инвентаризации.");
    }

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    let invRes;
    try {
      invRes = await client
        .from("inventories")
        .insert({
          title: cleanTitle,
          status: "in_progress",
          created_by: this.getEditorName() || null
        })
        .select()
        .single();
    } catch (e) {
      this._handleWriteError(e);
    }
    if (invRes.error) this._handleWriteError(invRes.error, invRes.status);

    const inv = invRes.data;
    const itemPayloads = activeEquipment.map(eq => ({
      inventory_id: inv.id,
      equipment_sn: eq.serial_number,
      system_status_snapshot: eq.status_name,
      check_result: "pending",
      docs_checked: false,
      comment: ""
    }));

    let itemsRes;
    try {
      itemsRes = await client.from("inventory_items").insert(itemPayloads).select();
    } catch (e) {
      this._handleWriteError(e);
    }
    if (itemsRes.error) this._handleWriteError(itemsRes.error, itemsRes.status);

    this._setSyncStatus("synced");
    this.data.inventories.unshift(inv);
    this.data.inventory_items.push(...(itemsRes.data || []));
    return inv;
  }

  async updateInventoryItem(itemId, updates) {
    if (!this.isSuperEditorMode()) throw new Error("Доступно только Супер-редактору.");
    const item = (this.data.inventory_items || []).find(i => Number(i.id) === Number(itemId));
    if (!item) throw new Error("Позиция ревизии не найдена.");

    const nowIso = new Date().toISOString();
    const payload = { ...updates };
    if (updates.check_result && updates.check_result !== "pending") {
      payload.checked_at = nowIso;
    }

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    let res;
    try {
      res = await client
        .from("inventory_items")
        .update(payload)
        .eq("id", Number(itemId))
        .select()
        .single();
    } catch (e) {
      this._handleWriteError(e);
    }
    if (res.error) this._handleWriteError(res.error, res.status);
    Object.assign(item, res.data);

    if (updates.check_result === "ok") {
      const eq = this.getEquipmentBySN(item.equipment_sn);
      try {
        const eqUpd = await client
          .from("equipment")
          .update({ last_inventoried_at: nowIso })
          .eq("serial_number", item.equipment_sn)
          .select()
          .single();
        if (!eqUpd.error && eq) Object.assign(eq, eqUpd.data);
      } catch (e) {}
    }

    this._setSyncStatus("synced");
    return item;
  }

  async completeInventory(inventoryId, summaryNotes = "") {
    if (!this.isSuperEditorMode()) throw new Error("Доступно только Супер-редактору.");
    const inv = (this.data.inventories || []).find(i => Number(i.id) === Number(inventoryId));
    if (!inv) throw new Error("Инвентаризация не найдена.");

    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    let res;
    try {
      res = await client
        .from("inventories")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          summary_notes: summaryNotes || ""
        })
        .eq("id", Number(inventoryId))
        .select()
        .single();
    } catch (e) {
      this._handleWriteError(e);
    }
    if (res.error) this._handleWriteError(res.error, res.status);
    Object.assign(inv, res.data);
    this._setSyncStatus("synced");
    return inv;
  }

  // --------------------------------------------------------------------------
  // Аналитика и KPI для Дашборда (Issue #4)
  // --------------------------------------------------------------------------
  getDashboardAnalytics() {
    const allEquipment = this.getEquipmentWithDetails();
    // Оборудование со статусом "полная передача" не отображается в дашборде как в наличии
    const equipment = allEquipment.filter(item => (item.status_name || "").toLowerCase() !== "полная передача");
    const types = this.getEquipmentTypes();

    const kpis = {
      total: equipment.length,
      warehouse: 0,
      subscriber: 0,
      employee: 0,
      search_dz: 0,
      written_off: 0
    };

    equipment.forEach(item => {
      const sName = (item.status_name || "").toLowerCase();
      if (sName === "на складе") kpis.warehouse++;
      else if (sName === "у абонента") kpis.subscriber++;
      else if (sName === "выдано сотруднику") kpis.employee++;
      else if (sName === "к поиску" || sName === "дз") kpis.search_dz++;
      else if (sName === "списано") kpis.written_off++;
    });

    // Разбивка остатков НА СКЛАДЕ по типам оборудования и операторам (Altel / Kcell / Без оператора)
    const warehouseItems = equipment.filter(item => (item.status_name || "").toLowerCase() === "на складе");
    const warehouseTypeOperatorBreakdown = types.map(t => {
      const itemsOfType = warehouseItems.filter(e => Number(e.equipment_type_id) === Number(t.id));
      let altel = 0;
      let kcell = 0;
      let none = 0;
      itemsOfType.forEach(it => {
        if (it.operator === "Altel") altel++;
        else if (it.operator === "Kcell") kcell++;
        else none++;
      });
      return {
        type_id: t.id,
        type_name: t.name,
        altel,
        kcell,
        none,
        total: itemsOfType.length
      };
    }).filter(row => row.total > 0);

    // Показываем ТОЛЬКО сотрудников с количеством > 0
    const activeEmployees = this.getEmployees(false);
    const employeeHoldings = activeEmployees
      .map(emp => {
        const heldItems = equipment.filter(e => Number(e.current_employee_id) === Number(emp.id));
        const typeCounts = {};
        heldItems.forEach(item => {
          typeCounts[item.type_name] = (typeCounts[item.type_name] || 0) + 1;
        });

        return {
          employee_id: emp.id,
          employee_name: emp.full_name,
          total_count: heldItems.length,
          type_breakdown: typeCounts,
          items: heldItems
        };
      })
      .filter(h => h.total_count > 0)
      .sort((a, b) => b.total_count - a.total_count);

    const recentMovements = this.getMovementsWithDetails().slice(0, 6);

    return {
      kpis,
      warehouseTypeOperatorBreakdown,
      employeeHoldings,
      recentMovements
    };
  }
}

window.db = new InventoryDatabase();
