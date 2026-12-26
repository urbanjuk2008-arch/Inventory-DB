/**
 * db.js — Облачный слой данных на базе Supabase (@supabase/supabase-js)
 * Таблицы:
 *   - records (id text PK, table_id text, data jsonb, updated_at timestamptz)
 *   - meta (key text PK, value jsonb)
 * Запись/обновление/удаление защищены RLS по заголовку x-editor-pin.
 */

const SUPABASE_URL = "https://rzjliungudkglppduhcc.supabase.co";
const SUPABASE_KEY = "sb_publishable_QcIQk0kMwnFZRJh0s8WovQ_a10pRS0x";

const LEGACY_STORAGE_KEY = "inventory_asset_db_v1";
const EDITOR_PIN_SESSION_KEY = "editor_pin";

class InventoryDatabase {
  constructor() {
    this.data = {
      statuses: [],
      equipment_types: [],
      employees: [],
      equipment: [],
      movements: []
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

  _handleWriteError(error, status) {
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
  // Управление PIN-кодом редактора (sessionStorage)
  // --------------------------------------------------------------------------
  getEditorPin() {
    return sessionStorage.getItem(EDITOR_PIN_SESSION_KEY) || "";
  }

  isEditorMode() {
    return /^\d{4}$/.test(this.getEditorPin());
  }

  setEditorPin(pin) {
    const clean = String(pin || "").trim();
    if (!/^\d{4}$/.test(clean)) {
      throw new Error("PIN-код должен состоять ровно из 4 цифр.");
    }
    sessionStorage.setItem(EDITOR_PIN_SESSION_KEY, clean);
    return true;
  }

  clearEditorPin() {
    sessionStorage.removeItem(EDITOR_PIN_SESSION_KEY);
  }

  isAdminMode() {
    return this.isEditorMode();
  }

  // --------------------------------------------------------------------------
  // Загрузка данных из таблиц records и meta
  // --------------------------------------------------------------------------
  async init() {
    await this.refresh();
  }

  async refresh() {
    this._setSyncStatus("saving");
    try {
      const client = this._getReadClient();
      const [recRes, metaRes] = await Promise.all([
        client.from("records").select("*"),
        client.from("meta").select("*")
      ]);

      if (recRes.error) throw recRes.error;
      if (metaRes.error) throw metaRes.error;

      const nextData = {
        statuses: [],
        equipment_types: [],
        employees: [],
        equipment: [],
        movements: []
      };

      (recRes.data || []).forEach(row => {
        if (!row || !row.table_id || !row.data) return;
        if (Object.prototype.hasOwnProperty.call(nextData, row.table_id)) {
          nextData[row.table_id].push(row.data);
        }
      });

      nextData.statuses.sort((a, b) => Number(a.id) - Number(b.id));
      nextData.equipment_types.sort((a, b) => Number(a.id) - Number(b.id));
      nextData.employees.sort((a, b) => Number(a.id) - Number(b.id));
      nextData.movements.sort((a, b) => Number(a.id) - Number(b.id));

      this.data = nextData;

      const nextMeta = {};
      (metaRes.data || []).forEach(row => {
        if (row && row.key) {
          nextMeta[row.key] = row.value;
        }
      });
      this.meta = nextMeta;

      this._setSyncStatus("synced");
    } catch (e) {
      console.error("Ошибка загрузки из Supabase:", e);
      this._setSyncStatus("error");
      throw e;
    }
  }

  // --------------------------------------------------------------------------
  // Вспомогательные методы записи в records и meta
  // --------------------------------------------------------------------------
  _recordId(tableId, item) {
    if (tableId === "statuses") return `status_${item.id}`;
    if (tableId === "equipment_types") return `type_${item.id}`;
    if (tableId === "employees") return `emp_${item.id}`;
    if (tableId === "equipment") return `eq_${item.serial_number}`;
    if (tableId === "movements") return `mov_${item.id}`;
    throw new Error(`Неизвестная таблица: ${tableId}`);
  }

  async _upsertRecords(itemsWithTable) {
    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const nowIso = new Date().toISOString();
    const payload = itemsWithTable.map(({ table_id, data }) => ({
      id: this._recordId(table_id, data),
      table_id,
      data,
      updated_at: nowIso
    }));

    const { error, status } = await client.from("records").upsert(payload, { onConflict: "id" });
    if (error) {
      this._handleWriteError(error, status);
    }
    this._setSyncStatus("synced");
  }

  async _deleteRecord(tableId, item) {
    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const id = this._recordId(tableId, item);
    const { error, status } = await client.from("records").delete().eq("id", id);
    if (error) {
      this._handleWriteError(error, status);
    }
    this._setSyncStatus("synced");
  }

  getMeta(key, defaultValue = null) {
    return Object.prototype.hasOwnProperty.call(this.meta, key) ? this.meta[key] : defaultValue;
  }

  async setMeta(key, value) {
    this._setSyncStatus("saving");
    const client = this._getWriteClient();
    const { error, status } = await client.from("meta").upsert({ key, value }, { onConflict: "key" });
    if (error) {
      this._handleWriteError(error, status);
    }
    this.meta[key] = value;
    this._setSyncStatus("synced");
  }

  // --------------------------------------------------------------------------
  // Одноразовая миграция старых данных из localStorage в Supabase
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

  async migrateLocalStorageToSupabase() {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) throw new Error("Локальные данные в localStorage не найдены.");
    const parsed = JSON.parse(raw);
    const rows = [];

    ["statuses", "equipment_types", "employees", "equipment", "movements"].forEach(tableId => {
      const list = Array.isArray(parsed[tableId]) ? parsed[tableId] : [];
      list.forEach(item => {
        rows.push({ table_id: tableId, data: item });
      });
    });

    if (rows.length === 0) {
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return 0;
    }

    await this._upsertRecords(rows);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    await this.refresh();
    return rows.length;
  }

  // --------------------------------------------------------------------------
  // Валидаторы полей (Контроль значений)
  // --------------------------------------------------------------------------
  validateOrderNumber(orderNumber) {
    if (!orderNumber) return { valid: false, message: "Номер заказа обязателен для заполнения." };
    const clean = String(orderNumber).trim();
    const regex = /^[1-9]\d{8}$/;
    if (!regex.test(clean)) {
      return {
        valid: false,
        message: "Номер заказа должен состоять ровно из 9 цифр и начинаться не с нуля (например, 123456789)."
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
      const rows = [];
      ["statuses", "equipment_types", "employees", "equipment", "movements"].forEach(tableId => {
        const list = Array.isArray(parsed[tableId]) ? parsed[tableId] : [];
        list.forEach(item => {
          rows.push({ table_id: tableId, data: item });
        });
      });
      if (rows.length > 0) {
        await this._upsertRecords(rows);
      }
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
      rows.push(["Серийный номер (SN)", "IMEI", "Наименование ТМЦ", "Статус", "Дата оприходования", "Лицевой счет", "Номер заказа", "Ответственный сотрудник", "Последнее обновление"]);
      const list = this.getEquipmentWithDetails();
      list.forEach(item => {
        rows.push([
          `"${item.serial_number || ""}"`,
          `"${item.imei || ""}"`,
          `"${item.type_name || ""}"`,
          `"${item.status_name || ""}"`,
          `"${item.received_date || ""}"`,
          `"${item.current_account_number || ""}"`,
          `"${item.current_order_number || ""}"`,
          `"${item.employee_name || ""}"`,
          `"${item.updated_at || ""}"`
        ]);
      });
    } else if (type === "movements") {
      filename = `movements_archive_${new Date().toISOString().slice(0, 10)}.csv`;
      rows.push(["ID", "SN Оборудования", "Наименование ТМЦ", "Операция", "Дата и время", "Сотрудник / Инициатор", "Лицевой счет", "Номер заказа", "Наличие имени", "Наличие IMEI", "Отработано", "Примечание"]);
      const list = this.getMovementsWithDetails();
      list.forEach(m => {
        rows.push([
          m.id,
          `"${m.equipment_sn || ""}"`,
          `"${m.type_name || ""}"`,
          `"${m.process_type || ""}"`,
          `"${m.movement_datetime || ""}"`,
          `"${m.employee_name || ""}"`,
          `"${m.account_number || ""}"`,
          `"${m.order_number || ""}"`,
          m.has_name ? "Да" : "Нет",
          m.has_imei ? "Да" : "Нет",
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
  // Справочник: Статусы (Добавление, Редактирование, Удаление)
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

    const newId = this.data.statuses.length > 0 ? Math.max(...this.data.statuses.map(s => Number(s.id))) + 1 : 1;
    const hex = color.startsWith("#") ? color : "#6366F1";
    const statusObj = { id: newId, name: trimmed, color: hex, bg: `${hex}20`, text: hex };

    await this._upsertRecords([{ table_id: "statuses", data: statusObj }]);
    this.data.statuses.push(statusObj);
    return statusObj;
  }

  async updateStatus(id, updateData) {
    const statusObj = this.getStatusById(id);
    if (!statusObj) throw new Error("Статус не найден.");

    const updated = { ...statusObj };
    if (updateData.name !== undefined) {
      const trimmed = updateData.name.trim();
      if (!trimmed) throw new Error("Название статуса не может быть пустым.");
      updated.name = trimmed;
    }

    if (updateData.color !== undefined) {
      const hex = updateData.color.startsWith("#") ? updateData.color : "#6366F1";
      updated.color = hex;
      updated.bg = `${hex}20`;
      updated.text = hex;
    }

    await this._upsertRecords([{ table_id: "statuses", data: updated }]);
    Object.assign(statusObj, updated);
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

    await this._deleteRecord("statuses", this.data.statuses[index]);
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
    const newId = this.data.employees.length > 0 ? Math.max(...this.data.employees.map(e => Number(e.id))) + 1 : 1;
    const employee = {
      id: newId,
      full_name: trimmed,
      status: "active",
      created_at: new Date().toISOString().slice(0, 10)
    };
    await this._upsertRecords([{ table_id: "employees", data: employee }]);
    this.data.employees.push(employee);
    return employee;
  }

  async updateEmployee(id, data) {
    const emp = this.getEmployeeById(id);
    if (!emp) throw new Error("Сотрудник не найден.");
    const updated = { ...emp };
    if (data.full_name !== undefined) {
      const trimmed = data.full_name.trim();
      if (!trimmed) throw new Error("ФИО сотрудника не может быть пустым.");
      updated.full_name = trimmed;
    }
    if (data.status !== undefined) updated.status = data.status;

    await this._upsertRecords([{ table_id: "employees", data: updated }]);
    Object.assign(emp, updated);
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

    await this._deleteRecord("employees", this.data.employees[index]);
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
  // Справочник: Наименования ТМЦ (Equipment_Types)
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

    const newId = this.data.equipment_types.length > 0 ? Math.max(...this.data.equipment_types.map(t => Number(t.id))) + 1 : 1;
    const item = { id: newId, name: trimmed };
    await this._upsertRecords([{ table_id: "equipment_types", data: item }]);
    this.data.equipment_types.push(item);
    return item;
  }

  async updateEquipmentType(id, name) {
    const item = this.getEquipmentTypeById(id);
    if (!item) throw new Error("Тип оборудования не найден.");
    const trimmed = name ? name.trim() : "";
    if (!trimmed) throw new Error("Наименование не может быть пустым.");
    const updated = { ...item, name: trimmed };
    await this._upsertRecords([{ table_id: "equipment_types", data: updated }]);
    item.name = trimmed;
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

    await this._deleteRecord("equipment_types", this.data.equipment_types[index]);
    this.data.equipment_types.splice(index, 1);
    return true;
  }

  // --------------------------------------------------------------------------
  // Реестр оборудования (Equipment)
  // --------------------------------------------------------------------------
  getEquipmentList() {
    return [...this.data.equipment];
  }

  getEquipmentBySN(sn) {
    if (!sn) return null;
    const cleanSn = String(sn).trim();
    return this.data.equipment.find(e => e.serial_number.toLowerCase() === cleanSn.toLowerCase()) || null;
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
    const imei = record.imei ? String(record.imei).trim() : null;
    const receivedDate = record.received_date || new Date().toISOString().slice(0, 10);
    const nowStr = new Date().toISOString().replace("T", " ").slice(0, 19);

    const newEquipment = {
      serial_number: sn,
      imei: imei || null,
      equipment_type_id: typeId,
      status_id: statusId,
      received_date: receivedDate,
      current_account_number: record.current_account_number || null,
      current_order_number: record.current_order_number || null,
      current_employee_id: record.current_employee_id ? Number(record.current_employee_id) : null,
      updated_at: nowStr
    };

    const batch = [{ table_id: "equipment", data: newEquipment }];
    let newMovement = null;

    if (createMovement) {
      newMovement = this._buildMovement({
        equipment_sn: sn,
        process_type: "Ввод в эксплуатацию",
        movement_datetime: `${receivedDate} 10:00`,
        employee_id: null,
        account_number: record.current_account_number || null,
        order_number: record.current_order_number || null,
        has_name: true,
        has_imei: Boolean(imei),
        is_processed: true,
        notes: movementNotes || "Первичное оприходование в систему"
      });
      batch.push({ table_id: "movements", data: newMovement });
    }

    await this._upsertRecords(batch);
    this.data.equipment.push(newEquipment);
    if (newMovement) this.data.movements.push(newMovement);
    return newEquipment;
  }

  async deleteEquipment(sn) {
    const index = this.data.equipment.findIndex(e => e.serial_number.toLowerCase() === sn.toLowerCase());
    if (index === -1) throw new Error("Оборудование не найдено.");
    await this._deleteRecord("equipment", this.data.equipment[index]);
    this.data.equipment.splice(index, 1);
  }

  // --------------------------------------------------------------------------
  // Архив передвижений (Movements)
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
    const list = this.getMovementsWithDetails();
    return list.filter(m => m.equipment_sn.toLowerCase() === sn.toLowerCase());
  }

  _buildMovement(movementData) {
    const newId = this.data.movements.length > 0 ? Math.max(...this.data.movements.map(m => Number(m.id))) + 1 : 1;
    return {
      id: newId,
      equipment_sn: String(movementData.equipment_sn).trim(),
      process_type: movementData.process_type || "Перемещение",
      movement_datetime: movementData.movement_datetime || new Date().toISOString().replace("T", " ").slice(0, 16),
      employee_id: movementData.employee_id ? Number(movementData.employee_id) : null,
      account_number: movementData.account_number || null,
      order_number: movementData.order_number || null,
      has_name: movementData.has_name !== undefined ? Boolean(movementData.has_name) : true,
      has_imei: movementData.has_imei !== undefined ? Boolean(movementData.has_imei) : true,
      is_processed: movementData.is_processed !== undefined ? Boolean(movementData.is_processed) : true,
      notes: movementData.notes || ""
    };
  }

  async toggleMovementProcessed(id) {
    const movement = this.data.movements.find(m => Number(m.id) === Number(id));
    if (!movement) throw new Error("Запись перемещения не найдена.");
    const updated = { ...movement, is_processed: !movement.is_processed };
    await this._upsertRecords([{ table_id: "movements", data: updated }]);
    movement.is_processed = updated.is_processed;
    return movement;
  }

  // --------------------------------------------------------------------------
  // Бизнес-логика выполнения операционных форм
  // --------------------------------------------------------------------------
  async performIssue(data) {
    const { serial_number, employee_id, datetime, notes } = data;
    const eq = this.getEquipmentBySN(serial_number);
    if (!eq) throw new Error(`Оборудование ${serial_number} не найдено.`);
    const emp = this.getEmployeeById(employee_id);
    if (!emp) throw new Error("Сотрудник не выбран или не найден.");

    const statusIssued = this.getStatusByName("выдано сотруднику") || { id: 3 };
    const updatedEq = {
      ...eq,
      status_id: statusIssued.id,
      current_employee_id: emp.id,
      current_account_number: null,
      current_order_number: null,
      updated_at: new Date().toISOString().replace("T", " ").slice(0, 19)
    };

    const newMovement = this._buildMovement({
      equipment_sn: eq.serial_number,
      process_type: "Выдача",
      movement_datetime: datetime || new Date().toISOString().replace("T", " ").slice(0, 16),
      employee_id: emp.id,
      account_number: null,
      order_number: null,
      has_name: true,
      has_imei: Boolean(eq.imei),
      is_processed: true,
      notes: notes || `Выдано сотруднику ${emp.full_name}`
    });

    await this._upsertRecords([
      { table_id: "equipment", data: updatedEq },
      { table_id: "movements", data: newMovement }
    ]);

    Object.assign(eq, updatedEq);
    this.data.movements.push(newMovement);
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

    const eq = this.getEquipmentBySN(serial_number);
    if (!eq) throw new Error(`Оборудование ${serial_number} не найдено.`);

    const accValidation = this.validateAccountNumber(account_number);
    if (!accValidation.valid) {
      throw new Error(accValidation.message);
    }

    const ordValidation = this.validateOrderNumber(order_number);
    if (!ordValidation.valid) {
      throw new Error(ordValidation.message);
    }

    const statusInstalled = this.getStatusByName("у абонента") || { id: 2 };
    const updatedEq = {
      ...eq,
      status_id: statusInstalled.id,
      current_account_number: accValidation.value,
      current_order_number: ordValidation.value,
      current_employee_id: null,
      equipment_type_id: enrich_type_id ? Number(enrich_type_id) : eq.equipment_type_id,
      imei: enrich_imei ? String(enrich_imei).trim() : eq.imei,
      updated_at: new Date().toISOString().replace("T", " ").slice(0, 19)
    };

    const newMovement = this._buildMovement({
      equipment_sn: eq.serial_number,
      process_type: "Установка",
      movement_datetime: datetime || new Date().toISOString().replace("T", " ").slice(0, 16),
      employee_id: employee_id ? Number(employee_id) : null,
      account_number: accValidation.value,
      order_number: ordValidation.value,
      has_name: has_name !== undefined ? Boolean(has_name) : true,
      has_imei: has_imei !== undefined ? Boolean(has_imei) : Boolean(updatedEq.imei),
      is_processed: true,
      notes: notes || `Установка на л/с ${accValidation.value}, заказ ${ordValidation.value}`
    });

    await this._upsertRecords([
      { table_id: "equipment", data: updatedEq },
      { table_id: "movements", data: newMovement }
    ]);

    Object.assign(eq, updatedEq);
    this.data.movements.push(newMovement);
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
      has_name,
      has_imei,
      enrich_type_id,
      enrich_imei,
      notes
    } = data;

    const eq = this.getEquipmentBySN(serial_number);
    if (!eq) throw new Error(`Оборудование ${serial_number} не найдено.`);

    let targetStatusName = "на складе";
    let clearAccount = true;

    if (process_type === "ДЗ") {
      const accToCheck = account_number || eq.current_account_number;
      if (!accToCheck || !accToCheck.trim()) {
        throw new Error("Для операции «ДЗ» необходимо указать лицевой счет должника!");
      }
    }

    let validOrder = null;
    if (order_number && order_number.trim()) {
      const ordValidation = this.validateOrderNumber(order_number);
      if (!ordValidation.valid) {
        throw new Error(ordValidation.message);
      }
      validOrder = ordValidation.value;
    }

    switch (process_type) {
      case "Снятие":
      case "перемещение с др складов":
        targetStatusName = "на складе";
        clearAccount = true;
        break;
      case "Списание":
        targetStatusName = "списано";
        clearAccount = true;
        break;
      case "ДЗ":
        targetStatusName = "ДЗ";
        clearAccount = false;
        break;
      case "вывести из склада":
        targetStatusName = "к поиску";
        clearAccount = false;
        break;
      default:
        targetStatusName = "на складе";
    }

    const statusObj = this.getStatusByName(targetStatusName) || { id: 1 };
    const updatedEq = {
      ...eq,
      status_id: statusObj.id,
      current_employee_id: null,
      current_account_number: clearAccount
        ? null
        : (account_number ? String(account_number).trim() : eq.current_account_number),
      current_order_number: clearAccount
        ? null
        : (validOrder || (order_number ? String(order_number).trim() : eq.current_order_number)),
      equipment_type_id: enrich_type_id ? Number(enrich_type_id) : eq.equipment_type_id,
      imei: enrich_imei ? String(enrich_imei).trim() : eq.imei,
      updated_at: new Date().toISOString().replace("T", " ").slice(0, 19)
    };

    const newMovement = this._buildMovement({
      equipment_sn: eq.serial_number,
      process_type: process_type,
      movement_datetime: datetime || new Date().toISOString().replace("T", " ").slice(0, 16),
      employee_id: employee_id ? Number(employee_id) : null,
      account_number: account_number || eq.current_account_number || null,
      order_number: validOrder || order_number || eq.current_order_number || null,
      has_name: has_name !== undefined ? Boolean(has_name) : true,
      has_imei: has_imei !== undefined ? Boolean(has_imei) : Boolean(updatedEq.imei),
      is_processed: true,
      notes: notes || `Операция: ${process_type}`
    });

    await this._upsertRecords([
      { table_id: "equipment", data: updatedEq },
      { table_id: "movements", data: newMovement }
    ]);

    Object.assign(eq, updatedEq);
    this.data.movements.push(newMovement);
    return { success: true };
  }

  // --------------------------------------------------------------------------
  // Аналитика и KPI для Дашборда
  // --------------------------------------------------------------------------
  getDashboardAnalytics() {
    const equipment = this.getEquipmentWithDetails();
    const statuses = this.getStatuses();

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

    const statusDistribution = statuses.map(st => {
      const count = equipment.filter(e => Number(e.status_id) === Number(st.id)).length;
      return {
        id: st.id,
        name: st.name,
        color: st.color,
        count: count,
        percentage: kpis.total > 0 ? Math.round((count / kpis.total) * 100) : 0
      };
    });

    const activeEmployees = this.getEmployees(false);
    const employeeHoldings = activeEmployees.map(emp => {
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
    }).sort((a, b) => b.total_count - a.total_count);

    const recentMovements = this.getMovementsWithDetails().slice(0, 6);

    return {
      kpis,
      statusDistribution,
      employeeHoldings,
      recentMovements
    };
  }
}

window.db = new InventoryDatabase();
