/**
 * Начальные справочные и демонстрационные данные для первого запуска
 */
const DEFAULT_SEED = {
  statuses: [
    { id: 1, name: "на складе", color: "#10B981", bg: "#D1FAE5", text: "#065F46" },       // зеленый
    { id: 2, name: "у абонента", color: "#3B82F6", bg: "#DBEAFE", text: "#1E40AF" },      // синий
    { id: 3, name: "выдано сотруднику", color: "#F59E0B", bg: "#FEF3C7", text: "#92400E" },// янтарный
    { id: 4, name: "к поиску", color: "#EC4899", bg: "#FCE7F3", text: "#9D174D" },        // розовый
    { id: 5, name: "списано", color: "#6B7280", bg: "#F3F4F6", text: "#374151" },         // серый
    { id: 6, name: "ДЗ", color: "#EF4444", bg: "#FEE2E2", text: "#991B1B" }              // красный (Дебиторская задолженность)
  ],

  equipment_types: [
    { id: 1, name: "5G РОУТЕР HUAWEI" },
    { id: 2, name: "ONT Терминал ZTE F670" },
    { id: 3, name: "Wi-Fi Роутер TP-Link Archer AX55" },
    { id: 4, name: "ТВ-Приставка SML-482 HD" },
    { id: 5, name: "Оптический кросс FOB-04" },
    { id: 6, name: "Коммутатор D-Link DGS-1100-08" }
  ],

  employees: [
    { id: 1, full_name: "Иванов Алексей Сергеевич", status: "active", created_at: "2026-08-10" },
    { id: 2, full_name: "Смирнов Дмитрий Владимирович", status: "active", created_at: "2026-08-12" },
    { id: 3, full_name: "Кузнецов Михаил Павлович", status: "active", created_at: "2026-08-15" },
    { id: 4, full_name: "Попов Артем Игоревич", status: "active", created_at: "2026-08-20" },
    { id: 5, full_name: "Васильев Роман Николаевич", status: "archived", created_at: "2026-07-01" }
  ],

  equipment: [
    {
      serial_number: "HW5G2026001",
      imei: "867542039182736",
      equipment_type_id: 1,
      status_id: 1, // на складе
      received_date: "2026-08-15",
      current_account_number: null,
      current_order_number: null,
      current_employee_id: null,
      updated_at: "2026-08-15 10:00:00"
    },
    {
      serial_number: "HW5G2026002",
      imei: "867542039182737",
      equipment_type_id: 1,
      status_id: 3, // выдано сотруднику
      received_date: "2026-08-15",
      current_account_number: null,
      current_order_number: null,
      current_employee_id: 1, // Иванов
      updated_at: "2026-08-28 09:30:00"
    },
    {
      serial_number: "ZTEF670991",
      imei: "863391028374619",
      equipment_type_id: 2,
      status_id: 2, // у абонента
      received_date: "2026-08-18",
      current_account_number: "ACC-774921",
      current_order_number: "ORD-2026-881",
      current_employee_id: null,
      updated_at: "2026-08-30 14:15:00"
    },
    {
      serial_number: "ZTEF670992",
      imei: "863391028374620",
      equipment_type_id: 2,
      status_id: 3, // выдано сотруднику
      received_date: "2026-08-18",
      current_account_number: null,
      current_order_number: null,
      current_employee_id: 2, // Смирнов
      updated_at: "2026-08-29 11:20:00"
    },
    {
      serial_number: "TPLAX557788",
      imei: null,
      equipment_type_id: 3,
      status_id: 1, // на складе
      received_date: "2026-08-22",
      current_account_number: null,
      current_order_number: null,
      current_employee_id: null,
      updated_at: "2026-08-22 16:45:00"
    },
    {
      serial_number: "SML48200331",
      imei: null,
      equipment_type_id: 4,
      status_id: 6, // ДЗ
      received_date: "2026-08-10",
      current_account_number: "ACC-552109",
      current_order_number: "ORD-2026-302",
      current_employee_id: null,
      updated_at: "2026-08-27 12:00:00"
    },
    {
      serial_number: "DLK11009944",
      imei: null,
      equipment_type_id: 6,
      status_id: 5, // списано
      received_date: "2026-07-15",
      current_account_number: null,
      current_order_number: null,
      current_employee_id: null,
      updated_at: "2026-08-25 15:30:00"
    },
    {
      serial_number: "HW5G2026003",
      imei: "867542039182738",
      equipment_type_id: 1,
      status_id: 3, // выдано сотруднику
      received_date: "2026-08-15",
      current_account_number: null,
      current_order_number: null,
      current_employee_id: 1, // Иванов
      updated_at: "2026-08-31 08:45:00"
    }
  ],

  movements: [
    {
      id: 1,
      equipment_sn: "HW5G2026001",
      process_type: "Ввод в эксплуатацию",
      movement_datetime: "2026-08-15 10:00",
      employee_id: null,
      account_number: null,
      order_number: null,
      has_name: true,
      has_imei: true,
      is_processed: true,
      notes: "Первичное оприходование партии"
    },
    {
      id: 2,
      equipment_sn: "HW5G2026002",
      process_type: "Выдача",
      movement_datetime: "2026-08-28 09:30",
      employee_id: 1, // Иванов
      account_number: null,
      order_number: null,
      has_name: true,
      has_imei: true,
      is_processed: true,
      notes: "Выдано монтажнику под наряд"
    },
    {
      id: 3,
      equipment_sn: "ZTEF670991",
      process_type: "Установка",
      movement_datetime: "2026-08-30 14:15",
      employee_id: 2, // Смирнов
      account_number: "ACC-774921",
      order_number: "ORD-2026-881",
      has_name: true,
      has_imei: true,
      is_processed: true,
      notes: "Подключение абонента по оптике"
    },
    {
      id: 4,
      equipment_sn: "ZTEF670992",
      process_type: "Выдача",
      movement_datetime: "2026-08-29 11:20",
      employee_id: 2, // Смирнов
      account_number: null,
      order_number: null,
      has_name: true,
      has_imei: true,
      is_processed: true,
      notes: "Выдача для работ на линии"
    },
    {
      id: 5,
      equipment_sn: "SML48200331",
      process_type: "ДЗ",
      movement_datetime: "2026-08-27 12:00",
      employee_id: 3, // Кузнецов
      account_number: "ACC-552109",
      order_number: "ORD-2026-302",
      has_name: true,
      has_imei: false,
      is_processed: true,
      notes: "Фиксация дебиторской задолженности за абонентом"
    },
    {
      id: 6,
      equipment_sn: "DLK11009944",
      process_type: "Списание",
      movement_datetime: "2026-08-25 15:30",
      employee_id: null,
      account_number: null,
      order_number: null,
      has_name: true,
      has_imei: false,
      is_processed: true,
      notes: "Выход из строя после грозы (акт №44)"
    },
    {
      id: 7,
      equipment_sn: "HW5G2026003",
      process_type: "Выдача",
      movement_datetime: "2026-08-31 08:45",
      employee_id: 1, // Иванов
      account_number: null,
      order_number: null,
      has_name: true,
      has_imei: true,
      is_processed: true,
      notes: "Выдано на установку в офис"
    }
  ]
};
