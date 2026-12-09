import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from './supabaseClient';

const REPAIR_PART_OPTIONS = [
  'Gear oil',
  'Engine oil',
  'Other lubricants',
  'Tire',
  'Spare parts',
  'Mechanician charges',
];

const EXPORT_HEADERS = [
  'Plate Number',
  'Vehicle Type',
  'Make & Model',
  'Year',
  'Chassis Number',
  'Engine Number',
  'Allocated Operation',
  'Insurance Expiry Date',
  'Insurance Status',
  'Revenue License Expiry Date',
  'Revenue License Status',
  'Driver / Owner',
  'Status',
  'Added Date',
];

const FUEL_EXPORT_HEADERS = [
  'Refill Date',
  'Recorded Date & Time',
  'Submitted By',
  'Plate Number',
  'Make & Model',
  'Allocated Operation',
  'Hire Details',
  'Liters',
  'Cost',
  'Odometer (km)',
  'Station / Notes',
];

const ODOMETER_EXPORT_HEADERS = [
  'Reading Date',
  'Month',
  'Plate Number',
  'Make & Model',
  'Allocated Operation',
  'Odometer (km)',
  'Submitted By',
  'Notes',
];

const MAINTENANCE_EXPORT_HEADERS = [
  'Maintenance Date',
  'Submitted Date & Time',
  'Submitted Account',
  'Plate Number',
  'Make & Model',
  'Driver',
  'Place',
  'Repair / Parts',
  'Repair Description',
  'Qty',
  'Unit Cost',
  'Total Cost',
];

function DownloadIcon({ size = 15 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function formatDisplayDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${String(dateStr).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(dateStr) : d.toLocaleDateString();
}

function formatDateTime(dateTimeStr) {
  if (!dateTimeStr) return '';
  const d = new Date(dateTimeStr);
  return Number.isNaN(d.getTime()) ? String(dateTimeStr) : d.toLocaleString();
}

function getTodayDateStr() {
  return new Date().toISOString().slice(0, 10);
}

function getExpiryStatus(dateStr) {
  if (!dateStr) return { label: 'Not Set', tone: 'neutral' };

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const expiry = new Date(`${String(dateStr).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(expiry.getTime())) {
    return { label: 'Not Set', tone: 'neutral' };
  }

  const diffDays = Math.ceil((expiry - today) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return { label: `Expired (${Math.abs(diffDays)}d ago)`, tone: 'expired' };
  }
  if (diffDays <= 30) {
    return { label: `Due in ${diffDays}d`, tone: 'soon' };
  }
  return { label: 'Valid', tone: 'valid' };
}

function getToneStyle(tone) {
  switch (tone) {
    case 'expired':
      return { backgroundColor: '#fee2e2', color: '#991b1b' };
    case 'soon':
      return { backgroundColor: '#fef3c7', color: '#92400e' };
    case 'valid':
      return { backgroundColor: '#dcfce7', color: '#166534' };
    default:
      return { backgroundColor: '#f1f5f9', color: '#475569' };
  }
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

function escapeHtmlCell(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildExportRows(vehicleList) {
  return vehicleList.map((v) => {
    const insStatus = getExpiryStatus(v.insuranceExpiry);
    const revStatus = getExpiryStatus(v.revenueLicenseExpiry);

    return {
      'Plate Number': v.plateNumber,
      'Vehicle Type': v.vehicleType,
      'Make & Model': v.makeModel,
      Year: v.year || '',
      'Chassis Number': v.chassisNumber || '',
      'Engine Number': v.engineNumber || '',
      'Allocated Operation': v.allocatedOperation || '',
      'Insurance Expiry Date': v.insuranceExpiry || '',
      'Insurance Status': insStatus.label,
      'Revenue License Expiry Date': v.revenueLicenseExpiry || '',
      'Revenue License Status': revStatus.label,
      'Driver / Owner': v.driverName || 'Unassigned',
      Status: v.status,
      'Added Date': formatDisplayDate(v.createdAt),
    };
  });
}

function triggerFileDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseCsvText(text) {
  const cleanText = text.replace(/^\uFEFF/, '');
  const rows = [];
  let currentRow = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const char = cleanText[i];
    const nextChar = cleanText[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        currentCell += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        currentCell += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (char === '\r' && nextChar === '\n') {
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
      i++;
    } else if (char === '\n' || char === '\r') {
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += char;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell !== ''));
}

function parseSpreadsheetContent(rawText) {
  const trimmed = rawText.trim();
  if (/<table[\s>]/i.test(trimmed)) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(trimmed, 'text/html');
    const trList = Array.from(doc.querySelectorAll('tr'));
    return trList
      .map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) =>
          (cell.textContent || '').trim()
        )
      )
      .filter((r) => r.some((c) => c !== ''));
  }

  const firstLine = trimmed.split(/\r?\n/)[0] || '';
  if (firstLine.includes('\t') && !firstLine.includes(',')) {
    return trimmed
      .split(/\r?\n/)
      .map((line) => line.split('\t').map((c) => c.trim()))
      .filter((r) => r.some((c) => c !== ''));
  }

  return parseCsvText(trimmed);
}

function normalizeHeaderKey(key) {
  return String(key || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeDateInput(val) {
  if (!val) return null;
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

function normalizeStatus(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('maint')) return 'In Maintenance';
  if (s.includes('inact')) return 'Inactive';
  return 'Active';
}

function dbRowToVehicle(row) {
  return {
    id: row.id,
    plateNumber: row.plate_number || '',
    vehicleType: row.vehicle_type || 'Truck',
    makeModel: row.make_model || '',
    year: row.year || '',
    chassisNumber: row.chassis_number || '',
    engineNumber: row.engine_number || '',
    allocatedOperation: row.allocated_operation || '',
    insuranceExpiry: row.insurance_expiry || '',
    revenueLicenseExpiry: row.revenue_license_expiry || '',
    driverName: row.driver_name || 'Unassigned',
    status: row.status || 'Active',
    createdAt: row.created_at || '',
  };
}

function vehicleToDbPayload(v) {
  return {
    plate_number: v.plateNumber.trim().toUpperCase(),
    vehicle_type: v.vehicleType || 'Truck',
    make_model: v.makeModel.trim(),
    year: v.year ? String(v.year).trim() : null,
    chassis_number: v.chassisNumber ? v.chassisNumber.trim().toUpperCase() : null,
    engine_number: v.engineNumber ? v.engineNumber.trim().toUpperCase() : null,
    allocated_operation: v.allocatedOperation
      ? v.allocatedOperation.trim()
      : null,
    insurance_expiry: normalizeDateInput(v.insuranceExpiry),
    revenue_license_expiry: normalizeDateInput(v.revenueLicenseExpiry),
    driver_name: v.driverName ? v.driverName.trim() : 'Unassigned',
    status: v.status || 'Active',
  };
}

function mapRowsToVehicles(matrix) {
  if (!matrix || matrix.length < 2) {
    return { items: [], skippedEmpty: 0 };
  }

  const headerRow = matrix[0].map(normalizeHeaderKey);
  const findCol = (aliases) => {
    for (const alias of aliases) {
      const idx = headerRow.indexOf(normalizeHeaderKey(alias));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const colMap = {
    plateNumber: findCol(['Plate Number', 'Plate No.', 'Plate', 'Registration']),
    vehicleType: findCol(['Vehicle Type', 'Type']),
    makeModel: findCol(['Make & Model', 'Make/Model', 'Model', 'Make']),
    year: findCol(['Year']),
    chassisNumber: findCol(['Chassis Number', 'Chassis No.', 'Chassis']),
    engineNumber: findCol(['Engine Number', 'Engine No.', 'Engine']),
    allocatedOperation: findCol([
      'Allocated Operation',
      'Operation',
      'Route / Operation',
    ]),
    insuranceExpiry: findCol([
      'Insurance Expiry Date',
      'Insurance Expiry',
      'Insurance',
    ]),
    revenueLicenseExpiry: findCol([
      'Revenue License Expiry Date',
      'Revenue License Expiry',
      'Revenue License',
    ]),
    driverName: findCol(['Driver / Owner', 'Driver', 'Owner']),
    status: findCol(['Status']),
  };

  const items = [];
  let skippedEmpty = 0;

  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i];
    const plate =
      colMap.plateNumber !== -1
        ? String(row[colMap.plateNumber] || '').trim().toUpperCase()
        : '';
    const model =
      colMap.makeModel !== -1
        ? String(row[colMap.makeModel] || '').trim()
        : '';

    if (!plate || !model) {
      skippedEmpty++;
      continue;
    }

    items.push({
      plateNumber: plate,
      vehicleType:
        colMap.vehicleType !== -1 && row[colMap.vehicleType]
          ? String(row[colMap.vehicleType]).trim()
          : 'Truck',
      makeModel: model,
      year: colMap.year !== -1 ? String(row[colMap.year] || '').trim() : '',
      chassisNumber:
        colMap.chassisNumber !== -1
          ? String(row[colMap.chassisNumber] || '').trim().toUpperCase()
          : '',
      engineNumber:
        colMap.engineNumber !== -1
          ? String(row[colMap.engineNumber] || '').trim().toUpperCase()
          : '',
      allocatedOperation:
        colMap.allocatedOperation !== -1
          ? String(row[colMap.allocatedOperation] || '').trim()
          : '',
      insuranceExpiry:
        colMap.insuranceExpiry !== -1
          ? normalizeDateInput(row[colMap.insuranceExpiry]) || ''
          : '',
      revenueLicenseExpiry:
        colMap.revenueLicenseExpiry !== -1
          ? normalizeDateInput(row[colMap.revenueLicenseExpiry]) || ''
          : '',
      driverName:
        colMap.driverName !== -1 && row[colMap.driverName]
          ? String(row[colMap.driverName]).trim()
          : 'Unassigned',
      status:
        colMap.status !== -1 ? normalizeStatus(row[colMap.status]) : 'Active',
    });
  }

  return { items, skippedEmpty };
}

const emptyForm = {
  plateNumber: '',
  vehicleType: 'Truck',
  makeModel: '',
  year: '',
  chassisNumber: '',
  engineNumber: '',
  allocatedOperation: '',
  insuranceExpiry: '',
  revenueLicenseExpiry: '',
  driverName: '',
  status: 'Active',
};

const emptyFuelForm = {
  vehicleId: '',
  fuelDate: getTodayDateStr(),
  hireDetails: '',
  liters: '',
  cost: '',
  odometerKm: '',
  stationOrNotes: '',
};

const emptyFuelEditForm = {
  vehicleId: '',
  fuelDate: '',
  hireDetails: '',
  liters: '',
  cost: '',
  odometerKm: '',
  stationOrNotes: '',
};

const emptyOdometerForm = {
  vehicleId: '',
  readingDate: getTodayDateStr(),
  odometerKm: '',
  submittedByName: '',
  notes: '',
};

const emptyOdometerEditForm = {
  vehicleId: '',
  readingDate: '',
  odometerKm: '',
  notes: '',
};

const emptyMaintenanceForm = {
  vehicleId: '',
  driverName: '',
  maintenanceDate: getTodayDateStr(),
  place: '',
  repairParts: REPAIR_PART_OPTIONS[0],
  repairDescription: '',
  qty: '1',
  cost: '',
};

const emptyMaintenanceEditForm = {
  vehicleId: '',
  driverName: '',
  maintenanceDate: '',
  place: '',
  repairParts: REPAIR_PART_OPTIONS[0],
  repairDescription: '',
  qty: '1',
  cost: '',
};

function getRoleBadgeInfo(role, loading) {
  if (loading) {
    return {
      label: 'Checking Role...',
      bg: '#e2e8f0',
      color: '#334155',
    };
  }
  switch (role) {
    case 'admin':
      return {
        label: 'ADMIN (Full Access)',
        bg: '#fae8ff',
        color: '#86198f',
      };
    case 'manager':
      return {
        label: 'MANAGER (View All — No Delete)',
        bg: '#dcfce7',
        color: '#166534',
      };
    case 'supervisor':
      return {
        label: 'SUPERVISOR (Fuel & Odometer)',
        bg: '#dbeafe',
        color: '#1e40af',
      };
    case 'driver':
      return {
        label: 'DRIVER (Fuel, Odometer, Maintenance & Own Records)',
        bg: '#fef3c7',
        color: '#92400e',
      };
    case 'ops':
      return {
        label: 'OPS (Read-Only)',
        bg: '#f1f5f9',
        color: '#334155',
      };
    default:
      return {
        label: 'NO ROLE ASSIGNED',
        bg: '#fee2e2',
        color: '#991b1b',
      };
  }
}

export default function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [userRole, setUserRole] = useState(null);
  const [roleLoading, setRoleLoading] = useState(false);

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [activeTab, setActiveTab] = useState('vehicles');
  const [vehicles, setVehicles] = useState([]);
  const [fuelLogs, setFuelLogs] = useState([]);
  const [odometerReadings, setOdometerReadings] = useState([]);
  const [maintenanceLogs, setMaintenanceLogs] = useState([]);
  const [dataLoading, setDataLoading] = useState(false);

  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const [fuelForm, setFuelForm] = useState(emptyFuelForm);
  const [fuelSubmitting, setFuelSubmitting] = useState(false);
  const [editingFuelId, setEditingFuelId] = useState(null);
  const [fuelEditForm, setFuelEditForm] = useState(emptyFuelEditForm);
  const [fuelUpdating, setFuelUpdating] = useState(false);

  const [fuelVehicleFilter, setFuelVehicleFilter] = useState('All');
  const [fuelDateFrom, setFuelDateFrom] = useState('');
  const [fuelDateTo, setFuelDateTo] = useState('');
  const [fuelOperationFilter, setFuelOperationFilter] = useState('All');

  const [odoForm, setOdoForm] = useState(emptyOdometerForm);
  const [odoSubmitting, setOdoSubmitting] = useState(false);
  const [editingOdoId, setEditingOdoId] = useState(null);
  const [odoEditForm, setOdoEditForm] = useState(emptyOdometerEditForm);
  const [odoUpdating, setOdoUpdating] = useState(false);
  const [odoVehicleFilter, setOdoVehicleFilter] = useState('All');
  const [odoDateFrom, setOdoDateFrom] = useState('');
  const [odoDateTo, setOdoDateTo] = useState('');

  const [maintForm, setMaintForm] = useState(emptyMaintenanceForm);
  const [maintSubmitting, setMaintSubmitting] = useState(false);
  const [editingMaintId, setEditingMaintId] = useState(null);
  const [maintEditForm, setMaintEditForm] = useState(emptyMaintenanceEditForm);
  const [maintUpdating, setMaintUpdating] = useState(false);
  const [maintVehicleFilter, setMaintVehicleFilter] = useState('All');
  const [maintDateFrom, setMaintDateFrom] = useState('');
  const [maintDateTo, setMaintDateTo] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [expiryFilter, setExpiryFilter] = useState('All');
  const [overwriteDuplicates, setOverwriteDuplicates] = useState(false);
  const [importBanner, setImportBanner] = useState(null);

  const fileInputRef = useRef(null);

  const isAdmin = userRole === 'admin';
  const isDriver = userRole === 'driver';
  const canManageVehicles = userRole === 'admin' || userRole === 'manager';
  const canManageFuel =
    userRole === 'admin' ||
    userRole === 'manager' ||
    userRole === 'supervisor' ||
    userRole === 'driver';
  const canEditFuel = isAdmin;
  const canSubmitOdometer =
    userRole === 'admin' ||
    userRole === 'manager' ||
    userRole === 'supervisor' ||
    userRole === 'driver';
  const canEditOdometer = isAdmin;
  const canSubmitMaintenance =
    userRole === 'admin' ||
    userRole === 'manager' ||
    userRole === 'supervisor' ||
    userRole === 'driver';
  const canEditMaintenance = isAdmin;
  const canDeleteAny = isAdmin;

  const loadAllData = useCallback(async (activeSession) => {
    if (!activeSession?.user) {
      setUserRole(null);
      setVehicles([]);
      setFuelLogs([]);
      setOdometerReadings([]);
      setMaintenanceLogs([]);
      return;
    }

    setRoleLoading(true);
    setDataLoading(true);
    setImportBanner(null);

    try {
      const { data: roleRow, error: roleError } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', activeSession.user.id)
        .maybeSingle();

      if (roleError) {
        setUserRole(null);
        setImportBanner({
          type: 'warn',
          text: `Could not verify user role: ${roleError.message}`,
        });
        return;
      }

      const resolvedRole = roleRow?.role || null;
      setUserRole(resolvedRole);

      if (!resolvedRole) {
        setVehicles([]);
        setImportBanner({
          type: 'warn',
          text: `No role assigned in user_roles for ${activeSession.user.email}. Contact an administrator.`,
        });
        return;
      }

      const [vehiclesRes, fuelRes, odoRes, maintRes] = await Promise.all([
        supabase.from('vehicles').select('*').order('id', { ascending: false }),
        supabase
          .from('fuel_logs')
          .select('*')
          .order('fuel_date', { ascending: false })
          .order('id', { ascending: false }),
        supabase
          .from('monthly_odometer_readings')
          .select('*')
          .order('reading_date', { ascending: false, nullsFirst: false })
          .order('reading_month', { ascending: false })
          .order('id', { ascending: false }),
        supabase
          .from('maintenance_logs')
          .select('*')
          .order('maintenance_date', { ascending: false })
          .order('id', { ascending: false }),
      ]);

      if (vehiclesRes.error) {
        setImportBanner({
          type: 'warn',
          text: `Failed to load vehicles: ${vehiclesRes.error.message}`,
        });
        return;
      }

      const mappedVehicles = (vehiclesRes.data || []).map(dbRowToVehicle);
      setVehicles(mappedVehicles);

      if (!fuelRes.error) {
        setFuelLogs(fuelRes.data || []);
      }
      if (!odoRes.error) {
        setOdometerReadings(odoRes.data || []);
      }
      if (!maintRes.error) {
        setMaintenanceLogs(maintRes.data || []);
      }

      if (mappedVehicles.length > 0) {
        const firstVehicle = mappedVehicles[0];
        const firstId = String(firstVehicle.id);
        const firstDriver =
          firstVehicle.driverName && firstVehicle.driverName !== 'Unassigned'
            ? firstVehicle.driverName
            : '';

        setFuelForm((prev) => ({
          ...prev,
          vehicleId: prev.vehicleId || firstId,
        }));
        setOdoForm((prev) => ({
          ...prev,
          vehicleId: prev.vehicleId || firstId,
        }));
        setMaintForm((prev) => ({
          ...prev,
          vehicleId: prev.vehicleId || firstId,
          driverName: prev.driverName || firstDriver,
        }));
      }
    } finally {
      setRoleLoading(false);
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data: { session: initialSession } }) => {
      if (!mounted) return;
      setSession(initialSession);
      setAuthLoading(false);
      if (initialSession) {
        loadAllData(initialSession);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      setAuthLoading(false);
      if (nextSession) {
        loadAllData(nextSession);
      } else {
        setUserRole(null);
        setVehicles([]);
        setFuelLogs([]);
        setOdometerReadings([]);
        setMaintenanceLogs([]);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadAllData]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setSigningIn(true);

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: loginEmail.trim(),
        password: loginPassword,
      });
      if (error) {
        setAuthError(error.message);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setLoginPassword('');
    setSearchQuery('');
    setStatusFilter('All');
    setExpiryFilter('All');
    setFuelVehicleFilter('All');
    setFuelDateFrom('');
    setFuelDateTo('');
    setFuelOperationFilter('All');
    setOdoVehicleFilter('All');
    setOdoDateFrom('');
    setOdoDateTo('');
    setMaintVehicleFilter('All');
    setMaintDateFrom('');
    setMaintDateTo('');
    setEditingId(null);
    setEditingFuelId(null);
    setEditingOdoId(null);
    setEditingMaintId(null);
    setForm(emptyForm);
    setImportBanner(null);
    setActiveTab('vehicles');
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleStartEdit = (vehicle) => {
    if (!canManageVehicles) return;
    setActiveTab('vehicles');
    setEditingId(vehicle.id);
    setForm({
      plateNumber: vehicle.plateNumber || '',
      vehicleType: vehicle.vehicleType || 'Truck',
      makeModel: vehicle.makeModel || '',
      year: vehicle.year || '',
      chassisNumber: vehicle.chassisNumber || '',
      engineNumber: vehicle.engineNumber || '',
      allocatedOperation: vehicle.allocatedOperation || '',
      insuranceExpiry: vehicle.insuranceExpiry || '',
      revenueLicenseExpiry: vehicle.revenueLicenseExpiry || '',
      driverName:
        vehicle.driverName === 'Unassigned' ? '' : vehicle.driverName || '',
      status: vehicle.status || 'Active',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setForm(emptyForm);
  };

  const handleSaveVehicle = async (e) => {
    e.preventDefault();
    if (!canManageVehicles) return;

    const cleanedPlate = form.plateNumber.trim().toUpperCase();
    if (!cleanedPlate || !form.makeModel.trim()) return;

    const duplicate = vehicles.some(
      (v) => v.plateNumber === cleanedPlate && v.id !== editingId
    );
    if (duplicate) {
      alert(`Vehicle ${cleanedPlate} is already registered.`);
      return;
    }

    setSubmitting(true);
    try {
      const payload = vehicleToDbPayload({ ...form, plateNumber: cleanedPlate });

      if (editingId) {
        const { data, error } = await supabase
          .from('vehicles')
          .update(payload)
          .eq('id', editingId)
          .select()
          .single();

        if (error) {
          alert(`Could not update vehicle: ${error.message}`);
          return;
        }

        setVehicles((prev) =>
          prev.map((v) => (v.id === editingId ? dbRowToVehicle(data) : v))
        );
        setEditingId(null);
        setForm(emptyForm);
        return;
      }

      const { data, error } = await supabase
        .from('vehicles')
        .insert(payload)
        .select()
        .single();

      if (error) {
        alert(`Could not save vehicle: ${error.message}`);
        return;
      }

      setVehicles((prev) => [dbRowToVehicle(data), ...prev]);
      setForm(emptyForm);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    if (!canDeleteAny) return;

    const { error } = await supabase.from('vehicles').delete().eq('id', id);
    if (error) {
      alert(`Could not delete vehicle: ${error.message}`);
      return;
    }

    if (editingId === id) {
      setEditingId(null);
      setForm(emptyForm);
    }
    setVehicles((prev) => prev.filter((v) => v.id !== id));
  };

  const handleStatusChange = async (id, newStatus) => {
    if (!canManageVehicles) return;

    const { data, error } = await supabase
      .from('vehicles')
      .update({ status: newStatus })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      alert(`Could not update status: ${error.message}`);
      return;
    }

    setVehicles((prev) =>
      prev.map((v) => (v.id === id ? dbRowToVehicle(data) : v))
    );
  };

  const handleAddFuelLog = async (e) => {
    e.preventDefault();
    if (!canManageFuel) return;

    const vid = String(fuelForm.vehicleId || '').trim();
    const normalizedLiters = String(fuelForm.liters ?? '')
      .replace(',', '.')
      .trim();
    const litersNum = Number(normalizedLiters);
    const normalizedCost = String(fuelForm.cost ?? '')
      .replace(',', '.')
      .trim();
    const costNum = normalizedCost === '' ? 0 : Number(normalizedCost);

    if (
      !vid ||
      normalizedLiters === '' ||
      Number.isNaN(litersNum) ||
      litersNum <= 0
    ) {
      alert(
        `Please select a vehicle and enter valid fuel liters. (Vehicle ID: "${vid || 'none'}", Liters: "${normalizedLiters || 'empty'}")`
      );
      return;
    }

    setFuelSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const submitterEmail = session?.user?.email || '';

      const payload = {
        vehicle_id: vid,
        fuel_date: fuelForm.fuelDate || nowIso.slice(0, 10),
        hire_details: fuelForm.hireDetails.trim() || null,
        liters: litersNum,
        cost: Number.isNaN(costNum) ? 0 : costNum,
        odometer_km:
          fuelForm.odometerKm !== '' ? Number(fuelForm.odometerKm) : null,
        station_or_notes: fuelForm.stationOrNotes.trim() || null,
        logged_by: session?.user?.id || null,
        submitted_by_email: submitterEmail,
        logged_at: nowIso,
      };

      const { data, error } = await supabase
        .from('fuel_logs')
        .insert(payload)
        .select()
        .single();

      if (error) {
        alert(`Could not save fuel log: ${error.message}`);
        return;
      }

      const enrichedRow = {
        ...data,
        submitted_by_email: data.submitted_by_email || submitterEmail,
        logged_at: data.logged_at || data.created_at || nowIso,
      };

      setFuelLogs((prev) => [enrichedRow, ...prev]);
      setFuelForm((prev) => ({
        ...emptyFuelForm,
        vehicleId: prev.vehicleId,
      }));
    } finally {
      setFuelSubmitting(false);
    }
  };

  const handleStartEditFuelLog = (item) => {
    if (!canEditFuel) return;
    setEditingFuelId(item.id);
    setFuelEditForm({
      vehicleId: String(item.vehicle_id || ''),
      fuelDate: String(item.fuel_date || getTodayDateStr()).slice(0, 10),
      hireDetails: item.hire_details || '',
      liters: item.liters ?? '',
      cost: item.cost ?? '',
      odometerKm: item.odometer_km ?? '',
      stationOrNotes: item.station_or_notes || '',
    });
  };

  const handleCancelEditFuelLog = () => {
    setEditingFuelId(null);
    setFuelEditForm(emptyFuelEditForm);
  };

  const handleUpdateFuelLog = async (e) => {
    e.preventDefault();
    if (!canEditFuel || !editingFuelId) return;

    const vid = String(fuelEditForm.vehicleId || '').trim();
    const litersNum = Number(
      String(fuelEditForm.liters ?? '').replace(',', '.').trim()
    );
    const costNum = Number(
      String(fuelEditForm.cost ?? '').replace(',', '.').trim()
    );

    if (!vid || Number.isNaN(litersNum) || litersNum <= 0) {
      alert('Please select a vehicle and enter valid fuel liters.');
      return;
    }

    setFuelUpdating(true);
    try {
      const payload = {
        vehicle_id: vid,
        fuel_date: fuelEditForm.fuelDate || getTodayDateStr(),
        hire_details: fuelEditForm.hireDetails.trim() || null,
        liters: litersNum,
        cost: Number.isNaN(costNum) ? 0 : costNum,
        odometer_km:
          fuelEditForm.odometerKm !== '' ? Number(fuelEditForm.odometerKm) : null,
        station_or_notes: fuelEditForm.stationOrNotes.trim() || null,
      };

      const { data, error } = await supabase
        .from('fuel_logs')
        .update(payload)
        .eq('id', editingFuelId)
        .select()
        .single();

      if (error) {
        alert(`Could not update fuel log: ${error.message}`);
        return;
      }

      setFuelLogs((prev) =>
        prev.map((row) => (row.id === editingFuelId ? { ...row, ...data } : row))
      );
      handleCancelEditFuelLog();
    } finally {
      setFuelUpdating(false);
    }
  };

  const handleDeleteFuelLog = async (id) => {
    if (!canDeleteAny) return;
    const { error } = await supabase.from('fuel_logs').delete().eq('id', id);
    if (error) {
      alert(`Could not delete fuel log: ${error.message}`);
      return;
    }
    if (editingFuelId === id) {
      handleCancelEditFuelLog();
    }
    setFuelLogs((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSaveOdometerReading = async (e) => {
    e.preventDefault();
    if (!canSubmitOdometer) return;

    const vid = String(odoForm.vehicleId || '').trim();
    const kmNum = Number(
      String(odoForm.odometerKm ?? '').replace(',', '.').trim()
    );
    const dateStr = String(odoForm.readingDate || '').trim();

    if (!vid || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      alert('Please choose a vehicle and valid date (YYYY-MM-DD).');
      return;
    }
    if (Number.isNaN(kmNum) || kmNum < 0) {
      alert('Please enter a valid odometer reading in km.');
      return;
    }

    const selectedVehicle = vehicles.find((v) => String(v.id) === vid);
    const plateStr = String(selectedVehicle?.plateNumber || '')
      .trim()
      .toUpperCase();

    if (!plateStr) {
      alert('Could not determine the vehicle plate number.');
      return;
    }

    setOdoSubmitting(true);
    try {
      const submitterEmail = session?.user?.email || '';
      const roleLabel = userRole || 'unknown';
      const payload = {
        vehicle_id: vid,
        plate_number: plateStr,
        reading_date: dateStr,
        reading_month: dateStr.slice(0, 7),
        odometer_km: kmNum,
        submitted_by_name: submitterEmail,
        submitted_by_role: roleLabel,
        notes: odoForm.notes.trim() || null,
      };

      const { data, error } = await supabase
        .from('monthly_odometer_readings')
        .insert(payload)
        .select()
        .single();

      if (error) {
        alert(`Could not save odometer reading: ${error.message}`);
        return;
      }

      const enrichedRow = {
        ...data,
        plate_number: data.plate_number || plateStr,
        submitted_by_name: data.submitted_by_name || submitterEmail,
        submitted_by_role: data.submitted_by_role || roleLabel,
      };

      setOdometerReadings((prev) => [enrichedRow, ...prev]);

      setOdoForm((prev) => ({
        ...prev,
        odometerKm: '',
        notes: '',
      }));
    } finally {
      setOdoSubmitting(false);
    }
  };

  const handleStartEditOdometerReading = (item) => {
    if (!canEditOdometer) return;
    const rawDate = item.reading_date
      ? String(item.reading_date).slice(0, 10)
      : item.reading_month
        ? `${item.reading_month}-01`
        : getTodayDateStr();

    setEditingOdoId(item.id);
    setOdoEditForm({
      vehicleId: String(item.vehicle_id || ''),
      readingDate: rawDate,
      odometerKm: item.odometer_km ?? '',
      notes: item.notes || '',
    });
  };

  const handleCancelEditOdometerReading = () => {
    setEditingOdoId(null);
    setOdoEditForm(emptyOdometerEditForm);
  };

  const handleUpdateOdometerReading = async (e) => {
    e.preventDefault();
    if (!canEditOdometer || !editingOdoId) return;

    const vid = String(odoEditForm.vehicleId || '').trim();
    const kmNum = Number(
      String(odoEditForm.odometerKm ?? '').replace(',', '.').trim()
    );
    const dateStr = String(odoEditForm.readingDate || '').trim();

    if (!vid || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      alert('Please choose a vehicle and valid date (YYYY-MM-DD).');
      return;
    }
    if (Number.isNaN(kmNum) || kmNum < 0) {
      alert('Please enter a valid odometer reading in km.');
      return;
    }

    const selectedVehicle = vehicles.find((v) => String(v.id) === vid);
    const plateStr = String(selectedVehicle?.plateNumber || '')
      .trim()
      .toUpperCase();

    if (!plateStr) {
      alert('Could not determine the vehicle plate number.');
      return;
    }

    setOdoUpdating(true);
    try {
      const payload = {
        vehicle_id: vid,
        plate_number: plateStr,
        reading_date: dateStr,
        reading_month: dateStr.slice(0, 7),
        odometer_km: kmNum,
        notes: odoEditForm.notes.trim() || null,
      };

      const { data, error } = await supabase
        .from('monthly_odometer_readings')
        .update(payload)
        .eq('id', editingOdoId)
        .select()
        .single();

      if (error) {
        alert(`Could not update odometer reading: ${error.message}`);
        return;
      }

      setOdometerReadings((prev) =>
        prev.map((row) =>
          row.id === editingOdoId
            ? { ...row, ...data, plate_number: data.plate_number || plateStr }
            : row
        )
      );
      handleCancelEditOdometerReading();
    } finally {
      setOdoUpdating(false);
    }
  };

  const handleDeleteOdometerReading = async (id) => {
    if (!canDeleteAny) return;
    const { error } = await supabase
      .from('monthly_odometer_readings')
      .delete()
      .eq('id', id);
    if (error) {
      alert(`Could not delete odometer reading: ${error.message}`);
      return;
    }
    if (editingOdoId === id) {
      handleCancelEditOdometerReading();
    }
    setOdometerReadings((prev) => prev.filter((item) => item.id !== id));
  };

  const handleMaintVehicleChange = (newVehicleId) => {
    const v = vehicles.find((item) => String(item.id) === String(newVehicleId));
    const autoDriver =
      v && v.driverName && v.driverName !== 'Unassigned' ? v.driverName : '';
    setMaintForm((prev) => ({
      ...prev,
      vehicleId: newVehicleId,
      driverName: autoDriver || prev.driverName,
    }));
  };

  const handleAddMaintenanceLog = async (e) => {
    e.preventDefault();
    if (!canSubmitMaintenance) return;

    const vid = String(maintForm.vehicleId || '').trim();
    const repairStr = String(maintForm.repairParts || '').trim();
    const descStr = String(maintForm.repairDescription || '').trim();
    const qtyNum = Number(String(maintForm.qty ?? '1').replace(',', '.').trim());
    const costNum = Number(String(maintForm.cost ?? '0').replace(',', '.').trim());
    const dateStr = String(maintForm.maintenanceDate || '').trim();

    if (!vid || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      alert('Please select a vehicle and valid maintenance date.');
      return;
    }
    if (!repairStr) {
      alert('Please select Repair / Parts.');
      return;
    }
    if (Number.isNaN(qtyNum) || qtyNum <= 0) {
      alert('Please enter a valid quantity greater than 0.');
      return;
    }
    if (Number.isNaN(costNum) || costNum < 0) {
      alert('Please enter a valid cost.');
      return;
    }

    const selectedVehicle = vehicles.find((v) => String(v.id) === vid);
    const plateStr = String(selectedVehicle?.plateNumber || '')
      .trim()
      .toUpperCase();
    const resolvedDriver =
      maintForm.driverName.trim() ||
      (selectedVehicle?.driverName && selectedVehicle.driverName !== 'Unassigned'
        ? selectedVehicle.driverName
        : '');

    setMaintSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const submitterEmail = session?.user?.email || '';
      const roleLabel = userRole || 'unknown';

      const payload = {
        vehicle_id: vid,
        plate_number: plateStr || null,
        driver_name: resolvedDriver || null,
        maintenance_date: dateStr,
        submitted_at: nowIso,
        submitted_by_email: submitterEmail,
        submitted_by_role: roleLabel,
        logged_by: session?.user?.id || null,
        place: maintForm.place.trim() || null,
        repair_parts: repairStr,
        repair_description: descStr || null,
        qty: qtyNum,
        cost: costNum,
      };

      const { data, error } = await supabase
        .from('maintenance_logs')
        .insert(payload)
        .select()
        .single();

      if (error) {
        alert(`Could not save maintenance record: ${error.message}`);
        return;
      }

      const enrichedRow = {
        ...data,
        plate_number: data.plate_number || plateStr,
        driver_name: data.driver_name || resolvedDriver,
        submitted_at: data.submitted_at || data.created_at || nowIso,
        submitted_by_email: data.submitted_by_email || submitterEmail,
        submitted_by_role: data.submitted_by_role || roleLabel,
        repair_description: data.repair_description ?? (descStr || null),
      };

      setMaintenanceLogs((prev) => [enrichedRow, ...prev]);
      setMaintForm((prev) => ({
        ...emptyMaintenanceForm,
        vehicleId: prev.vehicleId,
        driverName: resolvedDriver,
      }));
    } finally {
      setMaintSubmitting(false);
    }
  };

  const handleStartEditMaintenanceLog = (item) => {
    if (!canEditMaintenance) return;
    const existingRepair = item.repair_parts || REPAIR_PART_OPTIONS[0];
    setEditingMaintId(item.id);
    setMaintEditForm({
      vehicleId: String(item.vehicle_id || ''),
      driverName: item.driver_name || '',
      maintenanceDate: String(
        item.maintenance_date || getTodayDateStr()
      ).slice(0, 10),
      place: item.place || '',
      repairParts: existingRepair,
      repairDescription: item.repair_description || '',
      qty: item.qty ?? '1',
      cost: item.cost ?? '0',
    });
  };

  const handleCancelEditMaintenanceLog = () => {
    setEditingMaintId(null);
    setMaintEditForm(emptyMaintenanceEditForm);
  };

  const handleUpdateMaintenanceLog = async (e) => {
    e.preventDefault();
    if (!canEditMaintenance || !editingMaintId) return;

    const vid = String(maintEditForm.vehicleId || '').trim();
    const repairStr = String(maintEditForm.repairParts || '').trim();
    const descStr = String(maintEditForm.repairDescription || '').trim();
    const qtyNum = Number(
      String(maintEditForm.qty ?? '1').replace(',', '.').trim()
    );
    const costNum = Number(
      String(maintEditForm.cost ?? '0').replace(',', '.').trim()
    );
    const dateStr = String(maintEditForm.maintenanceDate || '').trim();

    if (!vid || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      alert('Please select a vehicle and valid maintenance date.');
      return;
    }
    if (!repairStr || Number.isNaN(qtyNum) || qtyNum <= 0) {
      alert('Please select Repair / Parts and a valid quantity.');
      return;
    }

    const selectedVehicle = vehicles.find((v) => String(v.id) === vid);
    const plateStr = String(selectedVehicle?.plateNumber || '')
      .trim()
      .toUpperCase();

    setMaintUpdating(true);
    try {
      const payload = {
        vehicle_id: vid,
        plate_number: plateStr || null,
        driver_name: maintEditForm.driverName.trim() || null,
        maintenance_date: dateStr,
        place: maintEditForm.place.trim() || null,
        repair_parts: repairStr,
        repair_description: descStr || null,
        qty: qtyNum,
        cost: Number.isNaN(costNum) ? 0 : costNum,
      };

      const { data, error } = await supabase
        .from('maintenance_logs')
        .update(payload)
        .eq('id', editingMaintId)
        .select()
        .single();

      if (error) {
        alert(`Could not update maintenance record: ${error.message}`);
        return;
      }

      setMaintenanceLogs((prev) =>
        prev.map((row) =>
          row.id === editingMaintId
            ? {
                ...row,
                ...data,
                plate_number: data.plate_number || plateStr,
                repair_description: data.repair_description ?? (descStr || null),
              }
            : row
        )
      );
      handleCancelEditMaintenanceLog();
    } finally {
      setMaintUpdating(false);
    }
  };

  const handleDeleteMaintenanceLog = async (id) => {
    if (!canDeleteAny) return;
    const { error } = await supabase
      .from('maintenance_logs')
      .delete()
      .eq('id', id);
    if (error) {
      alert(`Could not delete maintenance record: ${error.message}`);
      return;
    }
    if (editingMaintId === id) {
      handleCancelEditMaintenanceLog();
    }
    setMaintenanceLogs((prev) => prev.filter((item) => item.id !== id));
  };

  const vehicleById = new Map(vehicles.map((v) => [String(v.id), v]));

  const operationOptions = Array.from(
    new Set(
      vehicles
        .map((v) => (v.allocatedOperation || '').trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  const filteredVehicles = vehicles.filter((v) => {
    const q = searchQuery.toLowerCase();
    const matchesText =
      v.plateNumber.toLowerCase().includes(q) ||
      v.makeModel.toLowerCase().includes(q) ||
      v.driverName.toLowerCase().includes(q) ||
      v.vehicleType.toLowerCase().includes(q) ||
      (v.allocatedOperation || '').toLowerCase().includes(q) ||
      (v.chassisNumber || '').toLowerCase().includes(q) ||
      (v.engineNumber || '').toLowerCase().includes(q);

    const matchesStatus = statusFilter === 'All' || v.status === statusFilter;

    const insTone = getExpiryStatus(v.insuranceExpiry).tone;
    const revTone = getExpiryStatus(v.revenueLicenseExpiry).tone;
    const matchesExpiry =
      expiryFilter === 'All' ||
      (expiryFilter === 'Alert' &&
        (insTone === 'expired' ||
          insTone === 'soon' ||
          revTone === 'expired' ||
          revTone === 'soon')) ||
      (expiryFilter === 'Expired' &&
        (insTone === 'expired' || revTone === 'expired')) ||
      (expiryFilter === 'Soon' && (insTone === 'soon' || revTone === 'soon'));

    return matchesText && matchesStatus && matchesExpiry;
  });

  const filteredFuelLogs = fuelLogs.filter((item) => {
    const v = vehicleById.get(String(item.vehicle_id));
    const itemDate = String(item.fuel_date || '').slice(0, 10);
    const itemOperation = (v?.allocatedOperation || '').trim();

    if (
      fuelVehicleFilter !== 'All' &&
      String(item.vehicle_id || '') !== fuelVehicleFilter
    ) {
      return false;
    }

    if (fuelDateFrom && (!itemDate || itemDate < fuelDateFrom)) {
      return false;
    }

    if (fuelDateTo && (!itemDate || itemDate > fuelDateTo)) {
      return false;
    }

    if (fuelOperationFilter !== 'All') {
      if (fuelOperationFilter === '__UNASSIGNED__') {
        if (itemOperation !== '') return false;
      } else if (itemOperation !== fuelOperationFilter) {
        return false;
      }
    }

    return true;
  });

  const currentUserEmailLower = String(session?.user?.email || '')
    .trim()
    .toLowerCase();

  const roleScopedOdometerReadings = isDriver
    ? odometerReadings.filter(
        (r) =>
          String(r.submitted_by_name || '')
            .trim()
            .toLowerCase() === currentUserEmailLower
      )
    : odometerReadings;

  const filteredOdometerReadings = roleScopedOdometerReadings.filter((r) => {
    const itemDate = String(
      r.reading_date || (r.reading_month ? `${r.reading_month}-01` : '')
    ).slice(0, 10);

    if (
      odoVehicleFilter !== 'All' &&
      String(r.vehicle_id || '') !== odoVehicleFilter
    ) {
      return false;
    }

    if (odoDateFrom && (!itemDate || itemDate < odoDateFrom)) {
      return false;
    }

    if (odoDateTo && (!itemDate || itemDate > odoDateTo)) {
      return false;
    }

    return true;
  });

  const roleScopedMaintenanceLogs = isDriver
    ? maintenanceLogs.filter(
        (m) =>
          String(m.submitted_by_email || '')
            .trim()
            .toLowerCase() === currentUserEmailLower
      )
    : maintenanceLogs;

  const filteredMaintenanceLogs = roleScopedMaintenanceLogs.filter((m) => {
    const itemDate = String(m.maintenance_date || '').slice(0, 10);

    if (
      maintVehicleFilter !== 'All' &&
      String(m.vehicle_id || '') !== maintVehicleFilter
    ) {
      return false;
    }

    if (maintDateFrom && (!itemDate || itemDate < maintDateFrom)) {
      return false;
    }

    if (maintDateTo && (!itemDate || itemDate > maintDateTo)) {
      return false;
    }

    return true;
  });

  const totalMaintenanceCost = filteredMaintenanceLogs.reduce(
    (sum, item) => sum + Number(item.qty || 1) * Number(item.cost || 0),
    0
  );

  const alertCount = vehicles.filter((v) => {
    const insTone = getExpiryStatus(v.insuranceExpiry).tone;
    const revTone = getExpiryStatus(v.revenueLicenseExpiry).tone;
    return (
      insTone === 'expired' ||
      insTone === 'soon' ||
      revTone === 'expired' ||
      revTone === 'soon'
    );
  }).length;

  const totalFuelLiters = filteredFuelLogs.reduce(
    (sum, item) => sum + Number(item.liters || 0),
    0
  );
  const totalFuelCost = filteredFuelLogs.reduce(
    (sum, item) => sum + Number(item.cost || 0),
    0
  );

  const handleDownloadCSV = () => {
    if (filteredVehicles.length === 0) return;

    const rows = buildExportRows(filteredVehicles);
    const csvLines = [
      EXPORT_HEADERS.map(escapeCsvCell).join(','),
      ...rows.map((row) =>
        EXPORT_HEADERS.map((h) => escapeCsvCell(row[h])).join(',')
      ),
    ];

    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const dateStamp = getTodayDateStr();
    triggerFileDownload(blob, `vehicle-registry-${dateStamp}.csv`);
  };

  const handleDownloadExcel = () => {
    if (filteredVehicles.length === 0) return;

    const rows = buildExportRows(filteredVehicles);

    const headerHtml = EXPORT_HEADERS.map(
      (h) =>
        `<th style="background:#e2e8f0;font-weight:bold;border:1px solid #cbd5e1;padding:6px;">${escapeHtmlCell(
          h
        )}</th>`
    ).join('');

    const bodyHtml = rows
      .map(
        (row) =>
          `<tr>${EXPORT_HEADERS.map(
            (h) =>
              `<td style="border:1px solid #cbd5e1;padding:6px;">${escapeHtmlCell(
                row[h]
              )}</td>`
          ).join('')}</tr>`
      )
      .join('');

    const htmlDoc = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:x="urn:schemas-microsoft-com:office:excel"
            xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta charset="UTF-8" />
        </head>
        <body>
          <table>
            <thead><tr>${headerHtml}</tr></thead>
            <tbody>${bodyHtml}</tbody>
          </table>
        </body>
      </html>
    `;

    const blob = new Blob(['\uFEFF' + htmlDoc], {
      type: 'application/vnd.ms-excel;charset=utf-8;',
    });
    const dateStamp = getTodayDateStr();
    triggerFileDownload(blob, `vehicle-registry-${dateStamp}.xls`);
  };

  const buildFuelExportRows = (rowsToExport) =>
    rowsToExport.map((item) => {
      const v = vehicleById.get(String(item.vehicle_id));
      const recordedStamp = item.logged_at || item.created_at || '';
      return {
        'Refill Date': item.fuel_date || '',
        'Recorded Date & Time': formatDateTime(recordedStamp),
        'Submitted By':
          item.submitted_by_email || session?.user?.email || '-',
        'Plate Number': v ? v.plateNumber : String(item.vehicle_id || ''),
        'Make & Model': v ? v.makeModel : '',
        'Allocated Operation': v?.allocatedOperation || '',
        'Hire Details': item.hire_details || '',
        Liters: Number(item.liters || 0).toFixed(2),
        Cost: Number(item.cost || 0).toFixed(2),
        'Odometer (km)': item.odometer_km ?? '',
        'Station / Notes': item.station_or_notes || '',
      };
    });

  const getFilteredFuelFileSuffix = () => {
    const parts = [];
    if (fuelVehicleFilter !== 'All') {
      const v = vehicleById.get(String(fuelVehicleFilter));
      if (v?.plateNumber) {
        parts.push(v.plateNumber.replace(/[^a-z0-9]+/gi, '-'));
      }
    }
    if (fuelOperationFilter !== 'All') {
      parts.push(
        fuelOperationFilter === '__UNASSIGNED__'
          ? 'unassigned-op'
          : fuelOperationFilter.replace(/[^a-z0-9]+/gi, '-').toLowerCase()
      );
    }
    if (fuelDateFrom || fuelDateTo) {
      parts.push(`${fuelDateFrom || 'start'}_to_${fuelDateTo || 'end'}`);
    }
    return parts.length > 0 ? `-${parts.join('_')}` : '';
  };

  const handleDownloadFuelCSV = () => {
    if (filteredFuelLogs.length === 0) return;
    const rows = buildFuelExportRows(filteredFuelLogs);
    const csvLines = [
      FUEL_EXPORT_HEADERS.map(escapeCsvCell).join(','),
      ...rows.map((row) =>
        FUEL_EXPORT_HEADERS.map((h) => escapeCsvCell(row[h])).join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const dateStamp = getTodayDateStr();
    const suffix = getFilteredFuelFileSuffix();
    triggerFileDownload(blob, `fuel-logs${suffix}-${dateStamp}.csv`);
  };

  const handleDownloadFuelExcel = () => {
    if (filteredFuelLogs.length === 0) return;
    const rows = buildFuelExportRows(filteredFuelLogs);

    const headerHtml = FUEL_EXPORT_HEADERS.map(
      (h) =>
        `<th style="background:#e2e8f0;font-weight:bold;border:1px solid #cbd5e1;padding:6px;">${escapeHtmlCell(
          h
        )}</th>`
    ).join('');

    const bodyHtml = rows
      .map(
        (row) =>
          `<tr>${FUEL_EXPORT_HEADERS.map(
            (h) =>
              `<td style="border:1px solid #cbd5e1;padding:6px;">${escapeHtmlCell(
                row[h]
              )}</td>`
          ).join('')}</tr>`
      )
      .join('');

    const htmlDoc = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:x="urn:schemas-microsoft-com:office:excel"
            xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta charset="UTF-8" />
        </head>
        <body>
          <table>
            <thead><tr>${headerHtml}</tr></thead>
            <tbody>${bodyHtml}</tbody>
          </table>
        </body>
      </html>
    `;

    const blob = new Blob(['\uFEFF' + htmlDoc], {
      type: 'application/vnd.ms-excel;charset=utf-8;',
    });
    const dateStamp = getTodayDateStr();
    const suffix = getFilteredFuelFileSuffix();
    triggerFileDownload(blob, `fuel-logs${suffix}-${dateStamp}.xls`);
  };

  const buildOdometerExportRows = (rowsToExport) =>
    rowsToExport.map((r) => {
      const v = vehicleById.get(String(r.vehicle_id));
      const rawDate = r.reading_date
        ? String(r.reading_date).slice(0, 10)
        : r.reading_month || '';

      return {
        'Reading Date': rawDate,
        Month: r.reading_month || rawDate.slice(0, 7),
        'Plate Number': v
          ? v.plateNumber
          : r.plate_number || String(r.vehicle_id || ''),
        'Make & Model': v ? v.makeModel : '',
        'Allocated Operation': v?.allocatedOperation || '',
        'Odometer (km)': Number(r.odometer_km || 0),
        'Submitted By': r.submitted_by_name || '-',
        Notes: r.notes || '',
      };
    });

  const getFilteredOdometerFileSuffix = () => {
    const parts = [];
    if (odoVehicleFilter !== 'All') {
      const v = vehicleById.get(String(odoVehicleFilter));
      if (v?.plateNumber) {
        parts.push(v.plateNumber.replace(/[^a-z0-9]+/gi, '-'));
      }
    }
    if (odoDateFrom || odoDateTo) {
      parts.push(`${odoDateFrom || 'start'}_to_${odoDateTo || 'end'}`);
    }
    return parts.length > 0 ? `-${parts.join('_')}` : '';
  };

  const handleDownloadOdometerCSV = () => {
    if (filteredOdometerReadings.length === 0) return;
    const rows = buildOdometerExportRows(filteredOdometerReadings);
    const csvLines = [
      ODOMETER_EXPORT_HEADERS.map(escapeCsvCell).join(','),
      ...rows.map((row) =>
        ODOMETER_EXPORT_HEADERS.map((h) => escapeCsvCell(row[h])).join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const dateStamp = getTodayDateStr();
    const suffix = getFilteredOdometerFileSuffix();
    triggerFileDownload(blob, `odometer-readings${suffix}-${dateStamp}.csv`);
  };

  const handleDownloadOdometerExcel = () => {
    if (filteredOdometerReadings.length === 0) return;
    const rows = buildOdometerExportRows(filteredOdometerReadings);

    const headerHtml = ODOMETER_EXPORT_HEADERS.map(
      (h) =>
        `<th style="background:#e2e8f0;font-weight:bold;border:1px solid #cbd5e1;padding:6px;">${escapeHtmlCell(
          h
        )}</th>`
    ).join('');

    const bodyHtml = rows
      .map(
        (row) =>
          `<tr>${ODOMETER_EXPORT_HEADERS.map(
            (h) =>
              `<td style="border:1px solid #cbd5e1;padding:6px;">${escapeHtmlCell(
                row[h]
              )}</td>`
          ).join('')}</tr>`
      )
      .join('');

    const htmlDoc = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:x="urn:schemas-microsoft-com:office:excel"
            xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta charset="UTF-8" />
        </head>
        <body>
          <table>
            <thead><tr>${headerHtml}</tr></thead>
            <tbody>${bodyHtml}</tbody>
          </table>
        </body>
      </html>
    `;

    const blob = new Blob(['\uFEFF' + htmlDoc], {
      type: 'application/vnd.ms-excel;charset=utf-8;',
    });
    const dateStamp = getTodayDateStr();
    const suffix = getFilteredOdometerFileSuffix();
    triggerFileDownload(blob, `odometer-readings${suffix}-${dateStamp}.xls`);
  };

  const buildMaintenanceExportRows = (rowsToExport) =>
    rowsToExport.map((item) => {
      const v = vehicleById.get(String(item.vehicle_id));
      const qtyVal = Number(item.qty || 1);
      const unitCostVal = Number(item.cost || 0);
      return {
        'Maintenance Date': item.maintenance_date || '',
        'Submitted Date & Time': formatDateTime(
          item.submitted_at || item.created_at || ''
        ),
        'Submitted Account': item.submitted_by_email || '-',
        'Plate Number': v
          ? v.plateNumber
          : item.plate_number || String(item.vehicle_id || ''),
        'Make & Model': v ? v.makeModel : '',
        Driver: item.driver_name || v?.driverName || '-',
        Place: item.place || '-',
        'Repair / Parts': item.repair_parts || '',
        'Repair Description': item.repair_description || '',
        Qty: qtyVal,
        'Unit Cost': unitCostVal.toFixed(2),
        'Total Cost': (qtyVal * unitCostVal).toFixed(2),
      };
    });

  const handleDownloadMaintenanceCSV = () => {
    if (filteredMaintenanceLogs.length === 0) return;
    const rows = buildMaintenanceExportRows(filteredMaintenanceLogs);
    const csvLines = [
      MAINTENANCE_EXPORT_HEADERS.map(escapeCsvCell).join(','),
      ...rows.map((row) =>
        MAINTENANCE_EXPORT_HEADERS.map((h) => escapeCsvCell(row[h])).join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    triggerFileDownload(blob, `maintenance-logs-${getTodayDateStr()}.csv`);
  };

  const handleDownloadMaintenanceExcel = () => {
    if (filteredMaintenanceLogs.length === 0) return;
    const rows = buildMaintenanceExportRows(filteredMaintenanceLogs);

    const headerHtml = MAINTENANCE_EXPORT_HEADERS.map(
      (h) =>
        `<th style="background:#e2e8f0;font-weight:bold;border:1px solid #cbd5e1;padding:6px;">${escapeHtmlCell(
          h
        )}</th>`
    ).join('');

    const bodyHtml = rows
      .map(
        (row) =>
          `<tr>${MAINTENANCE_EXPORT_HEADERS.map(
            (h) =>
              `<td style="border:1px solid #cbd5e1;padding:6px;">${escapeHtmlCell(
                row[h]
              )}</td>`
          ).join('')}</tr>`
      )
      .join('');

    const htmlDoc = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:x="urn:schemas-microsoft-com:office:excel"
            xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta charset="UTF-8" />
        </head>
        <body>
          <table>
            <thead><tr>${headerHtml}</tr></thead>
            <tbody>${bodyHtml}</tbody>
          </table>
        </body>
      </html>
    `;

    const blob = new Blob(['\uFEFF' + htmlDoc], {
      type: 'application/vnd.ms-excel;charset=utf-8;',
    });
    triggerFileDownload(blob, `maintenance-logs-${getTodayDateStr()}.xls`);
  };

  const handleDownloadTemplate = () => {
    const templateHeaders = [
      'Plate Number',
      'Vehicle Type',
      'Make & Model',
      'Year',
      'Chassis Number',
      'Engine Number',
      'Allocated Operation',
      'Insurance Expiry Date',
      'Revenue License Expiry Date',
      'Driver / Owner',
      'Status',
    ];
    const sampleRow = [
      'WP CAA-1234',
      'Truck',
      'Isuzu Elf',
      '2022',
      'NKR85-7012345',
      '4JJ1-892341',
      'Colombo - Galle Line',
      '2027-06-30',
      '2027-03-15',
      'Kasun Perera',
      'Active',
    ];
    const csvLines = [
      templateHeaders.map(escapeCsvCell).join(','),
      sampleRow.map(escapeCsvCell).join(','),
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    triggerFileDownload(blob, 'vehicle-import-template.csv');
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canManageVehicles) return;

    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith('.xlsx')) {
      setImportBanner({
        type: 'warn',
        text: 'For direct browser import without extra libraries, save your Excel file as .csv or .xls first, then upload.',
      });
      return;
    }

    try {
      const content = await file.text();
      const matrix = parseSpreadsheetContent(content);
      const { items, skippedEmpty } = mapRowsToVehicles(matrix);

      if (items.length === 0) {
        setImportBanner({
          type: 'warn',
          text: 'No valid vehicle rows found. Make sure Plate Number and Make & Model columns are filled.',
        });
        return;
      }

      const existingPlates = new Set(vehicles.map((v) => v.plateNumber));
      const toInsert = [];
      const toUpdate = [];
      let skippedDuplicateCount = 0;

      for (const incoming of items) {
        if (existingPlates.has(incoming.plateNumber)) {
          if (overwriteDuplicates) {
            toUpdate.push(vehicleToDbPayload(incoming));
          } else {
            skippedDuplicateCount++;
          }
        } else {
          toInsert.push(vehicleToDbPayload(incoming));
        }
      }

      let addedCount = 0;
      let updatedCount = 0;

      if (toInsert.length > 0) {
        const { data: insertedRows, error: insertErr } = await supabase
          .from('vehicles')
          .insert(toInsert)
          .select();

        if (insertErr) {
          setImportBanner({
            type: 'warn',
            text: `Import failed while inserting: ${insertErr.message}`,
          });
          return;
        }
        addedCount = (insertedRows || []).length;
      }

      if (toUpdate.length > 0) {
        const { data: updatedRows, error: updateErr } = await supabase
          .from('vehicles')
          .upsert(toUpdate, { onConflict: 'plate_number' })
          .select();

        if (updateErr) {
          setImportBanner({
            type: 'warn',
            text: `Import failed while updating duplicates: ${updateErr.message}`,
          });
          return;
        }
        updatedCount = (updatedRows || []).length;
      }

      if (addedCount > 0 || updatedCount > 0) {
        const { data: refreshedRows } = await supabase
          .from('vehicles')
          .select('*')
          .order('id', { ascending: false });
        if (refreshedRows) {
          setVehicles(refreshedRows.map(dbRowToVehicle));
        }
      }

      const parts = [];
      if (addedCount > 0) parts.push(`${addedCount} added`);
      if (updatedCount > 0) parts.push(`${updatedCount} updated`);
      if (skippedDuplicateCount > 0)
        parts.push(`${skippedDuplicateCount} duplicate plates skipped`);
      if (skippedEmpty > 0)
        parts.push(`${skippedEmpty} incomplete rows skipped`);

      setImportBanner({
        type: 'success',
        text: `Imported "${file.name}": ${parts.join(', ')}.`,
      });
    } catch {
      setImportBanner({
        type: 'warn',
        text: `Could not read "${file.name}". Please verify the file is a valid CSV or XLS file.`,
      });
    }
  };

  if (authLoading) {
    return (
      <div style={styles.page}>
        <div style={styles.authCard}>
          <p style={styles.subtitle}>Checking session...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div style={styles.page}>
        <div style={styles.authCard}>
          <h1 style={styles.title}>Fleet &amp; Vehicle Registry Sign In</h1>
          <p style={styles.subtitle}>
            Sign in with your Supabase account to access the fleet system.
          </p>

          <form onSubmit={handleLogin} style={styles.authForm}>
            <div style={styles.field}>
              <label style={styles.label}>Email</label>
              <input
                style={styles.input}
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="name@company.com"
                required
              />
            </div>

            <div style={styles.field}>
              <label style={styles.label}>Password</label>
              <input
                style={styles.input}
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Enter your password"
                required
              />
            </div>

            {authError && <p style={styles.errorText}>{authError}</p>}

            <button
              type="submit"
              style={styles.primaryBtn}
              disabled={signingIn}
            >
              {signingIn ? 'Signing In...' : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const roleBadge = getRoleBadgeInfo(userRole, roleLoading);

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        <header style={styles.header}>
          <div>
            <div style={styles.titleRow}>
              <h1 style={styles.title}>Vehicle Registry &amp; Fleet Operations</h1>
              <span
                style={{
                  ...styles.roleBadge,
                  backgroundColor: roleBadge.bg,
                  color: roleBadge.color,
                }}
              >
                {roleBadge.label}
              </span>
            </div>
            <p style={styles.subtitle}>
              {session.user.email} | Total: <strong>{vehicles.length}</strong> |
              Showing: <strong>{filteredVehicles.length}</strong> | Expiry Alerts:{' '}
              <strong style={{ color: alertCount > 0 ? '#b91c1c' : '#15803d' }}>
                {alertCount}
              </strong>
            </p>
          </div>

          <div style={styles.headerActions}>
            <button
              type="button"
              onClick={handleSignOut}
              style={styles.signOutBtn}
            >
              Sign Out
            </button>
          </div>
        </header>

        <nav style={styles.tabBar}>
          <button
            type="button"
            onClick={() => setActiveTab('vehicles')}
            style={{
              ...styles.tabBtn,
              ...(activeTab === 'vehicles' ? styles.tabBtnActive : {}),
            }}
          >
            Vehicles ({vehicles.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('fuel')}
            style={{
              ...styles.tabBtn,
              ...(activeTab === 'fuel' ? styles.tabBtnActive : {}),
            }}
          >
            Fuel Management ({fuelLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('odometer')}
            style={{
              ...styles.tabBtn,
              ...(activeTab === 'odometer' ? styles.tabBtnActive : {}),
            }}
          >
            Monthly Odometer ({roleScopedOdometerReadings.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('maintenance')}
            style={{
              ...styles.tabBtn,
              ...(activeTab === 'maintenance' ? styles.tabBtnActive : {}),
            }}
          >
            Maintenance ({roleScopedMaintenanceLogs.length})
          </button>
        </nav>

        {importBanner && (
          <div
            style={{
              ...styles.banner,
              ...(importBanner.type === 'success'
                ? styles.bannerSuccess
                : styles.bannerWarn),
            }}
          >
            <span>{importBanner.text}</span>
            <button
              type="button"
              onClick={() => setImportBanner(null)}
              style={styles.bannerClose}
              aria-label="Dismiss message"
            >
              x
            </button>
          </div>
        )}

        {activeTab === 'vehicles' && (
          <>
            {canManageVehicles && (
              <form onSubmit={handleSaveVehicle} style={styles.card}>
                <h2 style={styles.sectionTitle}>
                  {editingId ? 'Edit Vehicle' : 'Add New Vehicle'}
                </h2>

                <div style={styles.grid}>
                  <div style={styles.field}>
                    <label style={styles.label}>Plate Number *</label>
                    <input
                      style={styles.input}
                      name="plateNumber"
                      placeholder="e.g., WP CAA-1234"
                      value={form.plateNumber}
                      onChange={handleChange}
                      required
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Vehicle Type</label>
                    <select
                      style={styles.input}
                      name="vehicleType"
                      value={form.vehicleType}
                      onChange={handleChange}
                    >
                      <option value="Truck">Truck</option>
                      <option value="Van">Van</option>
                      <option value="Car">Car</option>
                      <option value="Bus">Bus</option>
                      <option value="Motorcycle">Motorcycle</option>
                      <option value="Three-Wheeler">Three-Wheeler</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Make &amp; Model *</label>
                    <input
                      style={styles.input}
                      name="makeModel"
                      placeholder="e.g., Toyota Hilux"
                      value={form.makeModel}
                      onChange={handleChange}
                      required
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Year</label>
                    <input
                      style={styles.input}
                      type="number"
                      name="year"
                      placeholder="e.g., 2022"
                      value={form.year}
                      onChange={handleChange}
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Chassis Number</label>
                    <input
                      style={styles.input}
                      name="chassisNumber"
                      placeholder="e.g., MROFR22G00123456"
                      value={form.chassisNumber}
                      onChange={handleChange}
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Engine Number</label>
                    <input
                      style={styles.input}
                      name="engineNumber"
                      placeholder="e.g., 2KD-7654321"
                      value={form.engineNumber}
                      onChange={handleChange}
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Allocated Operation</label>
                    <input
                      style={styles.input}
                      name="allocatedOperation"
                      placeholder="e.g., Colombo - Kandy Distribution"
                      value={form.allocatedOperation}
                      onChange={handleChange}
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Insurance Expiry Date</label>
                    <input
                      style={styles.input}
                      type="date"
                      name="insuranceExpiry"
                      value={form.insuranceExpiry}
                      onChange={handleChange}
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>
                      Revenue License Expiry Date
                    </label>
                    <input
                      style={styles.input}
                      type="date"
                      name="revenueLicenseExpiry"
                      value={form.revenueLicenseExpiry}
                      onChange={handleChange}
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Driver / Owner</label>
                    <input
                      style={styles.input}
                      name="driverName"
                      placeholder="e.g., Kasun Perera"
                      value={form.driverName}
                      onChange={handleChange}
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Status</label>
                    <select
                      style={styles.input}
                      name="status"
                      value={form.status}
                      onChange={handleChange}
                    >
                      <option value="Active">Active</option>
                      <option value="In Maintenance">In Maintenance</option>
                      <option value="Inactive">Inactive</option>
                    </select>
                  </div>
                </div>

                <div style={styles.formActions}>
                  <button
                    type="submit"
                    style={styles.primaryBtn}
                    disabled={submitting}
                  >
                    {submitting
                      ? 'Saving...'
                      : editingId
                        ? 'Update Vehicle'
                        : 'Add Vehicle'}
                  </button>
                  {editingId && (
                    <button
                      type="button"
                      onClick={handleCancelEdit}
                      style={styles.secondaryBtn}
                    >
                      Cancel
                    </button>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.xls,.txt,text/csv"
                    onChange={handleImportFile}
                    style={{ display: 'none' }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    style={styles.importBtn}
                  >
                    Import CSV / XLS
                  </button>
                  <label style={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={overwriteDuplicates}
                      onChange={(e) => setOverwriteDuplicates(e.target.checked)}
                    />
                    Overwrite duplicate plates
                  </label>
                  <button
                    type="button"
                    onClick={handleDownloadTemplate}
                    style={{ ...styles.secondaryBtn, ...styles.iconBtn }}
                  >
                    <DownloadIcon />
                    <span>Download Template</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadCSV}
                    style={{ ...styles.secondaryBtn, ...styles.iconBtn }}
                    disabled={filteredVehicles.length === 0}
                  >
                    <DownloadIcon />
                    <span>Download CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadExcel}
                    style={{ ...styles.excelBtn, ...styles.iconBtn }}
                    disabled={filteredVehicles.length === 0}
                  >
                    <DownloadIcon />
                    <span>Download Excel (.xls)</span>
                  </button>
                </div>
              </form>
            )}

            <div style={styles.filterBar}>
              <div style={styles.field}>
                <label style={styles.label}>Search</label>
                <input
                  style={styles.input}
                  placeholder="Search plate, make/model, operation, driver, chassis..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <div style={styles.field}>
                <label style={styles.label}>Status Filter</label>
                <select
                  style={styles.input}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="All">All Statuses</option>
                  <option value="Active">Active</option>
                  <option value="In Maintenance">In Maintenance</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>

              <div style={styles.field}>
                <label style={styles.label}>Expiry Alerts</label>
                <select
                  style={styles.input}
                  value={expiryFilter}
                  onChange={(e) => setExpiryFilter(e.target.value)}
                >
                  <option value="All">All Vehicles</option>
                  <option value="Alert">Expired or Due (&lt;= 30d)</option>
                  <option value="Expired">Expired Only</option>
                  <option value="Soon">Due Within 30 Days</option>
                </select>
              </div>
            </div>

            <div style={styles.card}>
              <h2 style={styles.sectionTitle}>Registered Vehicles</h2>

              {dataLoading ? (
                <p style={styles.emptyText}>Loading vehicles...</p>
              ) : filteredVehicles.length === 0 ? (
                <p style={styles.emptyText}>No matching vehicles found.</p>
              ) : (
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Plate</th>
                        <th style={styles.th}>Type</th>
                        <th style={styles.th}>Make &amp; Model</th>
                        <th style={styles.th}>Year</th>
                        <th style={styles.th}>Allocated Operation</th>
                        <th style={styles.th}>Chassis / Engine</th>
                        <th style={styles.th}>Insurance Expiry</th>
                        <th style={styles.th}>Revenue Lic. Expiry</th>
                        <th style={styles.th}>Driver / Owner</th>
                        <th style={styles.th}>Status</th>
                        {canManageVehicles && (
                          <th style={styles.th}>Actions</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredVehicles.map((v) => {
                        const ins = getExpiryStatus(v.insuranceExpiry);
                        const rev = getExpiryStatus(v.revenueLicenseExpiry);

                        return (
                          <tr key={v.id}>
                            <td style={styles.td}>
                              <strong>{v.plateNumber}</strong>
                            </td>
                            <td style={styles.td}>{v.vehicleType}</td>
                            <td style={styles.td}>{v.makeModel}</td>
                            <td style={styles.td}>{v.year || '-'}</td>
                            <td style={styles.td}>
                              {v.allocatedOperation || '-'}
                            </td>
                            <td style={styles.td}>
                              <div>C: {v.chassisNumber || '-'}</div>
                              <div style={styles.subMeta}>
                                E: {v.engineNumber || '-'}
                              </div>
                            </td>
                            <td style={styles.td}>
                              <div>{v.insuranceExpiry || '-'}</div>
                              <span
                                style={{
                                  ...styles.badge,
                                  ...getToneStyle(ins.tone),
                                }}
                              >
                                {ins.label}
                              </span>
                            </td>
                            <td style={styles.td}>
                              <div>{v.revenueLicenseExpiry || '-'}</div>
                              <span
                                style={{
                                  ...styles.badge,
                                  ...getToneStyle(rev.tone),
                                }}
                              >
                                {rev.label}
                              </span>
                            </td>
                            <td style={styles.td}>{v.driverName}</td>
                            <td style={styles.td}>
                              {canManageVehicles ? (
                                <select
                                  style={styles.statusSelect}
                                  value={v.status}
                                  onChange={(e) =>
                                    handleStatusChange(v.id, e.target.value)
                                  }
                                >
                                  <option value="Active">Active</option>
                                  <option value="In Maintenance">
                                    In Maintenance
                                  </option>
                                  <option value="Inactive">Inactive</option>
                                </select>
                              ) : (
                                <span>{v.status}</span>
                              )}
                            </td>
                            {canManageVehicles && (
                              <td style={styles.td}>
                                <div style={styles.rowActions}>
                                  <button
                                    type="button"
                                    onClick={() => handleStartEdit(v)}
                                    style={styles.editBtn}
                                  >
                                    Edit
                                  </button>
                                  {canDeleteAny && (
                                    <button
                                      type="button"
                                      onClick={() => handleDelete(v.id)}
                                      style={styles.deleteBtn}
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'fuel' && (
          <>
            {canManageFuel && (
              <form onSubmit={handleAddFuelLog} style={styles.card}>
                <h2 style={styles.sectionTitle}>Log Fuel Refill</h2>
                <div style={styles.grid}>
                  <div style={styles.field}>
                    <label style={styles.label}>Vehicle *</label>
                    <select
                      style={styles.input}
                      value={fuelForm.vehicleId}
                      onChange={(e) =>
                        setFuelForm((prev) => ({
                          ...prev,
                          vehicleId: e.target.value,
                        }))
                      }
                      required
                    >
                      <option value="">Select vehicle</option>
                      {vehicles.map((v) => (
                        <option key={v.id} value={String(v.id)}>
                          {v.plateNumber} — {v.makeModel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Date *</label>
                    <input
                      style={styles.input}
                      type="date"
                      value={fuelForm.fuelDate}
                      onChange={(e) =>
                        setFuelForm((prev) => ({
                          ...prev,
                          fuelDate: e.target.value,
                        }))
                      }
                      required
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Hire Details</label>
                    <input
                      style={styles.input}
                      placeholder="e.g., Hire #104 - Colombo to Galle"
                      value={fuelForm.hireDetails}
                      onChange={(e) =>
                        setFuelForm((prev) => ({
                          ...prev,
                          hireDetails: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Liters *</label>
                    <input
                      style={styles.input}
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="e.g., 45.5"
                      value={fuelForm.liters}
                      onChange={(e) =>
                        setFuelForm((prev) => ({
                          ...prev,
                          liters: e.target.value,
                        }))
                      }
                      required
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Cost *</label>
                    <input
                      style={styles.input}
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="e.g., 16500"
                      value={fuelForm.cost}
                      onChange={(e) =>
                        setFuelForm((prev) => ({
                          ...prev,
                          cost: e.target.value,
                        }))
                      }
                      required
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Odometer (km)</label>
                    <input
                      style={styles.input}
                      type="number"
                      step="0.1"
                      placeholder="e.g., 54210"
                      value={fuelForm.odometerKm}
                      onChange={(e) =>
                        setFuelForm((prev) => ({
                          ...prev,
                          odometerKm: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Station / Notes</label>
                    <input
                      style={styles.input}
                      placeholder="e.g., Ceylon Petroleum - Peliyagoda"
                      value={fuelForm.stationOrNotes}
                      onChange={(e) =>
                        setFuelForm((prev) => ({
                          ...prev,
                          stationOrNotes: e.target.value,
                        }))
                      }
                    />
                  </div>
                </div>

                <div style={styles.formActions}>
                  <button
                    type="submit"
                    style={styles.primaryBtn}
                    disabled={fuelSubmitting}
                  >
                    {fuelSubmitting ? 'Saving...' : 'Save Fuel Log'}
                  </button>
                </div>
              </form>
            )}

            <div style={styles.filterBar}>
              <div style={styles.field}>
                <label style={styles.label}>Vehicle Number</label>
                <select
                  style={styles.input}
                  value={fuelVehicleFilter}
                  onChange={(e) => setFuelVehicleFilter(e.target.value)}
                >
                  <option value="All">All Vehicles</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={String(v.id)}>
                      {v.plateNumber} ({v.makeModel})
                    </option>
                  ))}
                </select>
              </div>

              <div style={styles.field}>
                <label style={styles.label}>From Date</label>
                <input
                  style={styles.input}
                  type="date"
                  value={fuelDateFrom}
                  onChange={(e) => setFuelDateFrom(e.target.value)}
                />
              </div>

              <div style={styles.field}>
                <label style={styles.label}>To Date</label>
                <input
                  style={styles.input}
                  type="date"
                  value={fuelDateTo}
                  onChange={(e) => setFuelDateTo(e.target.value)}
                />
              </div>

              <div style={styles.field}>
                <label style={styles.label}>Operation</label>
                <select
                  style={styles.input}
                  value={fuelOperationFilter}
                  onChange={(e) => setFuelOperationFilter(e.target.value)}
                >
                  <option value="All">All Operations</option>
                  {operationOptions.map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                  <option value="__UNASSIGNED__">Unassigned Operation</option>
                </select>
              </div>
            </div>

            <div style={styles.card}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  marginBottom: '16px',
                }}
              >
                <h2 style={{ ...styles.sectionTitle, margin: 0 }}>
                  Fuel Logs ({filteredFuelLogs.length} entries |{' '}
                  {totalFuelLiters.toFixed(2)} L | Total Cost:{' '}
                  {totalFuelCost.toFixed(2)})
                </h2>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '8px',
                    alignItems: 'center',
                  }}
                >
                  {(fuelVehicleFilter !== 'All' ||
                    fuelDateFrom ||
                    fuelDateTo ||
                    fuelOperationFilter !== 'All') && (
                    <button
                      type="button"
                      onClick={() => {
                        setFuelVehicleFilter('All');
                        setFuelDateFrom('');
                        setFuelDateTo('');
                        setFuelOperationFilter('All');
                      }}
                      style={styles.secondaryBtn}
                    >
                      Clear Filters
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadFuelCSV}
                    style={{ ...styles.secondaryBtn, ...styles.iconBtn }}
                    disabled={filteredFuelLogs.length === 0}
                  >
                    <DownloadIcon />
                    <span>Download Fuel CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadFuelExcel}
                    style={{ ...styles.excelBtn, ...styles.iconBtn }}
                    disabled={filteredFuelLogs.length === 0}
                  >
                    <DownloadIcon />
                    <span>Download Fuel Excel (.xls)</span>
                  </button>
                </div>
              </div>

              {filteredFuelLogs.length === 0 ? (
                <p style={styles.emptyText}>
                  No fuel logs match the selected filters.
                </p>
              ) : (
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Refill Date</th>
                        <th style={styles.th}>Recorded At</th>
                        <th style={styles.th}>Submitted By</th>
                        <th style={styles.th}>Vehicle</th>
                        <th style={styles.th}>Operation</th>
                        <th style={styles.th}>Hire Details</th>
                        <th style={styles.th}>Liters</th>
                        <th style={styles.th}>Cost</th>
                        <th style={styles.th}>Odometer (km)</th>
                        <th style={styles.th}>Station / Notes</th>
                        {(canEditFuel || canDeleteAny) && (
                          <th style={styles.th}>Actions</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredFuelLogs.map((item) => {
                        const v = vehicleById.get(String(item.vehicle_id));
                        const recordedStamp = item.logged_at || item.created_at;
                        const isEditingRow =
                          canEditFuel && editingFuelId === item.id;

                        if (isEditingRow) {
                          return (
                            <tr
                              key={item.id}
                              style={{ backgroundColor: '#f8fafc' }}
                            >
                              <td style={styles.td}>
                                <input
                                  style={styles.input}
                                  type="date"
                                  value={fuelEditForm.fuelDate}
                                  onChange={(e) =>
                                    setFuelEditForm((prev) => ({
                                      ...prev,
                                      fuelDate: e.target.value,
                                    }))
                                  }
                                />
                              </td>
                              <td style={styles.td}>
                                {recordedStamp
                                  ? formatDateTime(recordedStamp)
                                  : '-'}
                              </td>
                              <td style={styles.td}>
                                {item.submitted_by_email || '-'}
                              </td>
                              <td style={styles.td}>
                                <select
                                  style={styles.input}
                                  value={fuelEditForm.vehicleId}
                                  onChange={(e) =>
                                    setFuelEditForm((prev) => ({
                                      ...prev,
                                      vehicleId: e.target.value,
                                    }))
                                  }
                                >
                                  {vehicles.map((veh) => (
                                    <option key={veh.id} value={String(veh.id)}>
                                      {veh.plateNumber} ({veh.makeModel})
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td style={styles.td}>
                                {vehicleById.get(String(fuelEditForm.vehicleId))
                                  ?.allocatedOperation || '-'}
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={styles.input}
                                  value={fuelEditForm.hireDetails}
                                  onChange={(e) =>
                                    setFuelEditForm((prev) => ({
                                      ...prev,
                                      hireDetails: e.target.value,
                                    }))
                                  }
                                  placeholder="Hire details"
                                />
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={{ ...styles.input, width: '90px' }}
                                  type="number"
                                  step="0.01"
                                  min="0.01"
                                  value={fuelEditForm.liters}
                                  onChange={(e) =>
                                    setFuelEditForm((prev) => ({
                                      ...prev,
                                      liters: e.target.value,
                                    }))
                                  }
                                />
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={{ ...styles.input, width: '100px' }}
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={fuelEditForm.cost}
                                  onChange={(e) =>
                                    setFuelEditForm((prev) => ({
                                      ...prev,
                                      cost: e.target.value,
                                    }))
                                  }
                                />
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={{ ...styles.input, width: '100px' }}
                                  type="number"
                                  step="0.1"
                                  value={fuelEditForm.odometerKm}
                                  onChange={(e) =>
                                    setFuelEditForm((prev) => ({
                                      ...prev,
                                      odometerKm: e.target.value,
                                    }))
                                  }
                                />
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={styles.input}
                                  value={fuelEditForm.stationOrNotes}
                                  onChange={(e) =>
                                    setFuelEditForm((prev) => ({
                                      ...prev,
                                      stationOrNotes: e.target.value,
                                    }))
                                  }
                                  placeholder="Station / notes"
                                />
                              </td>
                              <td style={styles.td}>
                                <div style={styles.rowActions}>
                                  <button
                                    type="button"
                                    onClick={handleUpdateFuelLog}
                                    style={styles.primaryBtn}
                                    disabled={fuelUpdating}
                                  >
                                    {fuelUpdating ? 'Saving...' : 'Save'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={handleCancelEditFuelLog}
                                    style={styles.secondaryBtn}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={item.id}>
                            <td style={styles.td}>
                              {formatDisplayDate(item.fuel_date)}
                            </td>
                            <td style={styles.td}>
                              {recordedStamp
                                ? formatDateTime(recordedStamp)
                                : '-'}
                            </td>
                            <td style={styles.td}>
                              {item.submitted_by_email || '-'}
                            </td>
                            <td style={styles.td}>
                              {v
                                ? `${v.plateNumber} (${v.makeModel})`
                                : item.vehicle_id}
                            </td>
                            <td style={styles.td}>
                              {v?.allocatedOperation || '-'}
                            </td>
                            <td style={styles.td}>
                              {item.hire_details || '-'}
                            </td>
                            <td style={styles.td}>
                              {Number(item.liters || 0).toFixed(2)} L
                            </td>
                            <td style={styles.td}>
                              {Number(item.cost || 0).toFixed(2)}
                            </td>
                            <td style={styles.td}>
                              {item.odometer_km ?? '-'}
                            </td>
                            <td style={styles.td}>
                              {item.station_or_notes || '-'}
                            </td>
                            {(canEditFuel || canDeleteAny) && (
                              <td style={styles.td}>
                                <div style={styles.rowActions}>
                                  {canEditFuel && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleStartEditFuelLog(item)
                                      }
                                      style={styles.editBtn}
                                    >
                                      Edit
                                    </button>
                                  )}
                                  {canDeleteAny && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteFuelLog(item.id)}
                                      style={styles.deleteBtn}
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'odometer' && (
          <>
            {canSubmitOdometer && (
              <form onSubmit={handleSaveOdometerReading} style={styles.card}>
                <h2 style={styles.sectionTitle}>
                  Submit Monthly Odometer Reading
                </h2>
                <div style={styles.grid}>
                  <div style={styles.field}>
                    <label style={styles.label}>Vehicle *</label>
                    <select
                      style={styles.input}
                      value={odoForm.vehicleId}
                      onChange={(e) =>
                        setOdoForm((prev) => ({
                          ...prev,
                          vehicleId: e.target.value,
                        }))
                      }
                      required
                    >
                      <option value="">Select vehicle</option>
                      {vehicles.map((v) => (
                        <option key={v.id} value={String(v.id)}>
                          {v.plateNumber} — {v.makeModel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Date (YYYY-MM-DD) *</label>
                    <input
                      style={styles.input}
                      type="date"
                      value={odoForm.readingDate}
                      onChange={(e) =>
                        setOdoForm((prev) => ({
                          ...prev,
                          readingDate: e.target.value,
                        }))
                      }
                      required
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Odometer Reading (km) *</label>
                    <input
                      style={styles.input}
                      type="number"
                      step="0.1"
                      min="0"
                      placeholder="e.g., 55800"
                      value={odoForm.odometerKm}
                      onChange={(e) =>
                        setOdoForm((prev) => ({
                          ...prev,
                          odometerKm: e.target.value,
                        }))
                      }
                      required
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Submitted By (Auto)</label>
                    <input
                      style={{
                        ...styles.input,
                        backgroundColor: '#f8fafc',
                        color: '#475569',
                      }}
                      type="text"
                      value={session.user.email || ''}
                      readOnly
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Notes</label>
                    <input
                      style={styles.input}
                      placeholder="Optional remarks"
                      value={odoForm.notes}
                      onChange={(e) =>
                        setOdoForm((prev) => ({
                          ...prev,
                          notes: e.target.value,
                        }))
                      }
                    />
                  </div>
                </div>

                <div style={styles.formActions}>
                  <button
                    type="submit"
                    style={styles.primaryBtn}
                    disabled={odoSubmitting}
                  >
                    {odoSubmitting
                      ? 'Saving...'
                      : 'Save Monthly Odometer'}
                  </button>
                </div>
              </form>
            )}

            <div style={styles.filterBar}>
              <div style={styles.field}>
                <label style={styles.label}>Vehicle Number</label>
                <select
                  style={styles.input}
                  value={odoVehicleFilter}
                  onChange={(e) => setOdoVehicleFilter(e.target.value)}
                >
                  <option value="All">All Vehicles</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={String(v.id)}>
                      {v.plateNumber} ({v.makeModel})
                    </option>
                  ))}
                </select>
              </div>

              <div style={styles.field}>
                <label style={styles.label}>From Date</label>
                <input
                  style={styles.input}
                  type="date"
                  value={odoDateFrom}
                  onChange={(e) => setOdoDateFrom(e.target.value)}
                />
              </div>

              <div style={styles.field}>
                <label style={styles.label}>To Date</label>
                <input
                  style={styles.input}
                  type="date"
                  value={odoDateTo}
                  onChange={(e) => setOdoDateTo(e.target.value)}
                />
              </div>
            </div>

            <div style={styles.card}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  marginBottom: '16px',
                }}
              >
                <h2 style={{ ...styles.sectionTitle, margin: 0 }}>
                  Monthly Odometer Readings ({filteredOdometerReadings.length})
                  {isDriver ? ' — Your Submitted Records Only' : ''}
                </h2>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '8px',
                    alignItems: 'center',
                  }}
                >
                  {(odoVehicleFilter !== 'All' ||
                    odoDateFrom ||
                    odoDateTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setOdoVehicleFilter('All');
                        setOdoDateFrom('');
                        setOdoDateTo('');
                      }}
                      style={styles.secondaryBtn}
                    >
                      Clear Filters
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadOdometerCSV}
                    style={{ ...styles.secondaryBtn, ...styles.iconBtn }}
                    disabled={filteredOdometerReadings.length === 0}
                  >
                    <DownloadIcon />
                    <span>Download Odometer CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadOdometerExcel}
                    style={{ ...styles.excelBtn, ...styles.iconBtn }}
                    disabled={filteredOdometerReadings.length === 0}
                  >
                    <DownloadIcon />
                    <span>Download Odometer Excel (.xls)</span>
                  </button>
                </div>
              </div>

              {filteredOdometerReadings.length === 0 ? (
                <p style={styles.emptyText}>
                  No monthly odometer readings match the selected filters.
                </p>
              ) : (
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Date</th>
                        <th style={styles.th}>Vehicle</th>
                        <th style={styles.th}>Odometer (km)</th>
                        <th style={styles.th}>Submitted By</th>
                        <th style={styles.th}>Notes</th>
                        {(canEditOdometer || canDeleteAny) && (
                          <th style={styles.th}>Actions</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredOdometerReadings.map((r) => {
                        const v = vehicleById.get(String(r.vehicle_id));
                        const isEditingOdoRow =
                          canEditOdometer && editingOdoId === r.id;

                        if (isEditingOdoRow) {
                          return (
                            <tr
                              key={r.id}
                              style={{ backgroundColor: '#f8fafc' }}
                            >
                              <td style={styles.td}>
                                <input
                                  style={styles.input}
                                  type="date"
                                  value={odoEditForm.readingDate}
                                  onChange={(e) =>
                                    setOdoEditForm((prev) => ({
                                      ...prev,
                                      readingDate: e.target.value,
                                    }))
                                  }
                                />
                              </td>
                              <td style={styles.td}>
                                <select
                                  style={styles.input}
                                  value={odoEditForm.vehicleId}
                                  onChange={(e) =>
                                    setOdoEditForm((prev) => ({
                                      ...prev,
                                      vehicleId: e.target.value,
                                    }))
                                  }
                                >
                                  {vehicles.map((veh) => (
                                    <option key={veh.id} value={String(veh.id)}>
                                      {veh.plateNumber} ({veh.makeModel})
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={{ ...styles.input, width: '120px' }}
                                  type="number"
                                  step="0.1"
                                  min="0"
                                  value={odoEditForm.odometerKm}
                                  onChange={(e) =>
                                    setOdoEditForm((prev) => ({
                                      ...prev,
                                      odometerKm: e.target.value,
                                    }))
                                  }
                                />
                              </td>
                              <td style={styles.td}>
                                {r.submitted_by_name || '-'}
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={styles.input}
                                  value={odoEditForm.notes}
                                  onChange={(e) =>
                                    setOdoEditForm((prev) => ({
                                      ...prev,
                                      notes: e.target.value,
                                    }))
                                  }
                                  placeholder="Notes"
                                />
                              </td>
                              <td style={styles.td}>
                                <div style={styles.rowActions}>
                                  <button
                                    type="button"
                                    onClick={handleUpdateOdometerReading}
                                    style={styles.primaryBtn}
                                    disabled={odoUpdating}
                                  >
                                    {odoUpdating ? 'Saving...' : 'Save'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={handleCancelEditOdometerReading}
                                    style={styles.secondaryBtn}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={r.id}>
                            <td style={styles.td}>
                              <strong>
                                {r.reading_date
                                  ? formatDisplayDate(r.reading_date)
                                  : r.reading_month}
                              </strong>
                            </td>
                            <td style={styles.td}>
                              {v
                                ? `${v.plateNumber} (${v.makeModel})`
                                : r.plate_number || r.vehicle_id}
                            </td>
                            <td style={styles.td}>
                              {Number(r.odometer_km || 0).toLocaleString()} km
                            </td>
                            <td style={styles.td}>
                              {r.submitted_by_name || '-'}
                            </td>
                            <td style={styles.td}>{r.notes || '-'}</td>
                            {(canEditOdometer || canDeleteAny) && (
                              <td style={styles.td}>
                                <div style={styles.rowActions}>
                                  {canEditOdometer && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleStartEditOdometerReading(r)
                                      }
                                      style={styles.editBtn}
                                    >
                                      Edit
                                    </button>
                                  )}
                                  {canDeleteAny && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDeleteOdometerReading(r.id)
                                      }
                                      style={styles.deleteBtn}
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'maintenance' && (
          <>
            {canSubmitMaintenance && (
              <form onSubmit={handleAddMaintenanceLog} style={styles.card}>
                <h2 style={styles.sectionTitle}>Log Vehicle Maintenance</h2>
                <div style={styles.grid}>
                  <div style={styles.field}>
                    <label style={styles.label}>Vehicle *</label>
                    <select
                      style={styles.input}
                      value={maintForm.vehicleId}
                      onChange={(e) => handleMaintVehicleChange(e.target.value)}
                      required
                    >
                      <option value="">Select vehicle</option>
                      {vehicles.map((v) => (
                        <option key={v.id} value={String(v.id)}>
                          {v.plateNumber} — {v.makeModel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Driver</label>
                    <input
                      style={styles.input}
                      placeholder="e.g., Kasun Perera"
                      value={maintForm.driverName}
                      onChange={(e) =>
                        setMaintForm((prev) => ({
                          ...prev,
                          driverName: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Date *</label>
                    <input
                      style={styles.input}
                      type="date"
                      value={maintForm.maintenanceDate}
                      onChange={(e) =>
                        setMaintForm((prev) => ({
                          ...prev,
                          maintenanceDate: e.target.value,
                        }))
                      }
                      required
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Submitted Account (Auto)</label>
                    <input
                      style={{
                        ...styles.input,
                        backgroundColor: '#f8fafc',
                        color: '#475569',
                      }}
                      type="text"
                      value={session.user.email || ''}
                      readOnly
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>
                      Submitted Date &amp; Time (Auto)
                    </label>
                    <input
                      style={{
                        ...styles.input,
                        backgroundColor: '#f8fafc',
                        color: '#475569',
                      }}
                      type="text"
                      value={formatDateTime(new Date().toISOString())}
                      readOnly
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Place</label>
                    <input
                      style={styles.input}
                      placeholder="e.g., United Motors Workshop"
                      value={maintForm.place}
                      onChange={(e) =>
                        setMaintForm((prev) => ({
                          ...prev,
                          place: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Repair / Parts *</label>
                    <select
                      style={styles.input}
                      value={maintForm.repairParts}
                      onChange={(e) =>
                        setMaintForm((prev) => ({
                          ...prev,
                          repairParts: e.target.value,
                        }))
                      }
                      required
                    >
                      {REPAIR_PART_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Qty *</label>
                    <input
                      style={styles.input}
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="1"
                      value={maintForm.qty}
                      onChange={(e) =>
                        setMaintForm((prev) => ({
                          ...prev,
                          qty: e.target.value,
                        }))
                      }
                      required
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Cost *</label>
                    <input
                      style={styles.input}
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="e.g., 12500"
                      value={maintForm.cost}
                      onChange={(e) =>
                        setMaintForm((prev) => ({
                          ...prev,
                          cost: e.target.value,
                        }))
                      }
                      required
                    />
                  </div>
                </div>

                <div style={{ ...styles.field, marginTop: '14px' }}>
                  <label style={styles.label}>Repair Description</label>
                  <textarea
                    style={styles.textarea}
                    rows={3}
                    placeholder="Enter specific repair details, part numbers, or work notes..."
                    value={maintForm.repairDescription}
                    onChange={(e) =>
                      setMaintForm((prev) => ({
                        ...prev,
                        repairDescription: e.target.value,
                      }))
                    }
                  />
                </div>

                <div style={styles.formActions}>
                  <button
                    type="submit"
                    style={styles.primaryBtn}
                    disabled={maintSubmitting}
                  >
                    {maintSubmitting ? 'Saving...' : 'Save Maintenance Log'}
                  </button>
                </div>
              </form>
            )}

            <div style={styles.filterBar}>
              <div style={styles.field}>
                <label style={styles.label}>Vehicle Number</label>
                <select
                  style={styles.input}
                  value={maintVehicleFilter}
                  onChange={(e) => setMaintVehicleFilter(e.target.value)}
                >
                  <option value="All">All Vehicles</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={String(v.id)}>
                      {v.plateNumber} ({v.makeModel})
                    </option>
                  ))}
                </select>
              </div>

              <div style={styles.field}>
                <label style={styles.label}>From Date</label>
                <input
                  style={styles.input}
                  type="date"
                  value={maintDateFrom}
                  onChange={(e) => setMaintDateFrom(e.target.value)}
                />
              </div>

              <div style={styles.field}>
                <label style={styles.label}>To Date</label>
                <input
                  style={styles.input}
                  type="date"
                  value={maintDateTo}
                  onChange={(e) => setMaintDateTo(e.target.value)}
                />
              </div>
            </div>

            <div style={styles.card}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  marginBottom: '16px',
                }}
              >
                <h2 style={{ ...styles.sectionTitle, margin: 0 }}>
                  Maintenance Logs ({filteredMaintenanceLogs.length} entries | Total
                  Cost: {totalMaintenanceCost.toFixed(2)})
                  {isDriver ? ' — Your Submitted Records Only' : ''}
                </h2>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '8px',
                    alignItems: 'center',
                  }}
                >
                  {(maintVehicleFilter !== 'All' ||
                    maintDateFrom ||
                    maintDateTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setMaintVehicleFilter('All');
                        setMaintDateFrom('');
                        setMaintDateTo('');
                      }}
                      style={styles.secondaryBtn}
                    >
                      Clear Filters
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadMaintenanceCSV}
                    style={{ ...styles.secondaryBtn, ...styles.iconBtn }}
                    disabled={filteredMaintenanceLogs.length === 0}
                  >
                    <DownloadIcon />
                    <span>Download Maintenance CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadMaintenanceExcel}
                    style={{ ...styles.excelBtn, ...styles.iconBtn }}
                    disabled={filteredMaintenanceLogs.length === 0}
                  >
                    <DownloadIcon />
                    <span>Download Maintenance Excel (.xls)</span>
                  </button>
                </div>
              </div>

              {filteredMaintenanceLogs.length === 0 ? (
                <p style={styles.emptyText}>
                  No maintenance logs match the selected filters.
                </p>
              ) : (
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Date</th>
                        <th style={styles.th}>Vehicle</th>
                        <th style={styles.th}>Driver</th>
                        <th style={styles.th}>Submitted Date &amp; Time</th>
                        <th style={styles.th}>Submitted Account</th>
                        <th style={styles.th}>Place</th>
                        <th style={styles.th}>Repair / Parts</th>
                        <th style={styles.th}>Repair Description</th>
                        <th style={styles.th}>Qty</th>
                        <th style={styles.th}>Cost</th>
                        {(canEditMaintenance || canDeleteAny) && (
                          <th style={styles.th}>Actions</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMaintenanceLogs.map((item) => {
                        const v = vehicleById.get(String(item.vehicle_id));
                        const submittedStamp =
                          item.submitted_at || item.created_at;
                        const isEditingMaintRow =
                          canEditMaintenance && editingMaintId === item.id;

                        if (isEditingMaintRow) {
                          return (
                            <tr
                              key={item.id}
                              style={{ backgroundColor: '#f8fafc' }}
                            >
                              <td style={styles.td}>
                                <input
                                  style={styles.input}
                                  type="date"
                                  value={maintEditForm.maintenanceDate}
                                  onChange={(e) =>
                                    setMaintEditForm((prev) => ({
                                      ...prev,
                                      maintenanceDate: e.target.value,
                                    }))
                                  }
                                />
                              </td>
                              <td style={styles.td}>
                                <select
                                  style={styles.input}
                                  value={maintEditForm.vehicleId}
                                  onChange={(e) =>
                                    setMaintEditForm((prev) => ({
                                      ...prev,
                                      vehicleId: e.target.value,
                                    }))
                                  }
                                >
                                  {vehicles.map((veh) => (
                                    <option key={veh.id} value={String(veh.id)}>
                                      {veh.plateNumber} ({veh.makeModel})
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={styles.input}
                                  value={maintEditForm.driverName}
                                  onChange={(e) =>
                                    setMaintEditForm((prev) => ({
                                      ...prev,
                                      driverName: e.target.value,
                                    }))
                                  }
                                  placeholder="Driver"
                                />
                              </td>
                              <td style={styles.td}>
                                {submittedStamp
                                  ? formatDateTime(submittedStamp)
                                  : '-'}
                              </td>
                              <td style={styles.td}>
                                {item.submitted_by_email || '-'}
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={styles.input}
                                  value={maintEditForm.place}
                                  onChange={(e) =>
                                    setMaintEditForm((prev) => ({
                                      ...prev,
                                      place: e.target.value,
                                    }))
                                  }
                                  placeholder="Place"
                                />
                              </td>
                              <td style={styles.td}>
                                <select
                                  style={styles.input}
                                  value={maintEditForm.repairParts}
                                  onChange={(e) =>
                                    setMaintEditForm((prev) => ({
                                      ...prev,
                                      repairParts: e.target.value,
                                    }))
                                  }
                                >
                                  {REPAIR_PART_OPTIONS.map((option) => (
                                    <option key={option} value={option}>
                                      {option}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td style={styles.td}>
                                <textarea
                                  style={{ ...styles.textarea, minWidth: '180px' }}
                                  rows={2}
                                  value={maintEditForm.repairDescription}
                                  onChange={(e) =>
                                    setMaintEditForm((prev) => ({
                                      ...prev,
                                      repairDescription: e.target.value,
                                    }))
                                  }
                                  placeholder="Repair description"
                                />
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={{ ...styles.input, width: '80px' }}
                                  type="number"
                                  step="0.01"
                                  min="0.01"
                                  value={maintEditForm.qty}
                                  onChange={(e) =>
                                    setMaintEditForm((prev) => ({
                                      ...prev,
                                      qty: e.target.value,
                                    }))
                                  }
                                />
                              </td>
                              <td style={styles.td}>
                                <input
                                  style={{ ...styles.input, width: '100px' }}
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={maintEditForm.cost}
                                  onChange={(e) =>
                                    setMaintEditForm((prev) => ({
                                      ...prev,
                                      cost: e.target.value,
                                    }))
                                  }
                                />
                              </td>
                              <td style={styles.td}>
                                <div style={styles.rowActions}>
                                  <button
                                    type="button"
                                    onClick={handleUpdateMaintenanceLog}
                                    style={styles.primaryBtn}
                                    disabled={maintUpdating}
                                  >
                                    {maintUpdating ? 'Saving...' : 'Save'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={handleCancelEditMaintenanceLog}
                                    style={styles.secondaryBtn}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={item.id}>
                            <td style={styles.td}>
                              <strong>
                                {formatDisplayDate(item.maintenance_date)}
                              </strong>
                            </td>
                            <td style={styles.td}>
                              {v
                                ? `${v.plateNumber} (${v.makeModel})`
                                : item.plate_number || item.vehicle_id}
                            </td>
                            <td style={styles.td}>
                              {item.driver_name || v?.driverName || '-'}
                            </td>
                            <td style={styles.td}>
                              {submittedStamp
                                ? formatDateTime(submittedStamp)
                                : '-'}
                            </td>
                            <td style={styles.td}>
                              {item.submitted_by_email || '-'}
                            </td>
                            <td style={styles.td}>{item.place || '-'}</td>
                            <td style={styles.td}>{item.repair_parts}</td>
                            <td style={styles.td}>
                              {item.repair_description || '-'}
                            </td>
                            <td style={styles.td}>{Number(item.qty || 1)}</td>
                            <td style={styles.td}>
                              {Number(item.cost || 0).toFixed(2)}
                            </td>
                            {(canEditMaintenance || canDeleteAny) && (
                              <td style={styles.td}>
                                <div style={styles.rowActions}>
                                  {canEditMaintenance && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleStartEditMaintenanceLog(item)
                                      }
                                      style={styles.editBtn}
                                    >
                                      Edit
                                    </button>
                                  )}
                                  {canDeleteAny && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDeleteMaintenanceLog(item.id)
                                      }
                                      style={styles.deleteBtn}
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: '100vh',
    backgroundColor: '#f1f5f9',
    padding: '24px 16px',
    fontFamily:
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    color: '#0f172a',
  },
  container: {
    maxWidth: '1240px',
    margin: '0 auto',
  },
  authCard: {
    maxWidth: '420px',
    margin: '60px auto',
    backgroundColor: '#ffffff',
    padding: '28px',
    borderRadius: '12px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
  },
  authForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    marginTop: '16px',
  },
  header: {
    backgroundColor: '#ffffff',
    padding: '20px 24px',
    borderRadius: '12px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '16px',
    marginBottom: '16px',
  },
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '10px',
  },
  title: {
    margin: 0,
    fontSize: '24px',
    fontWeight: 700,
  },
  roleBadge: {
    fontSize: '11px',
    fontWeight: 700,
    padding: '4px 10px',
    borderRadius: '999px',
    letterSpacing: '0.03em',
  },
  subtitle: {
    margin: '6px 0 0',
    color: '#475569',
    fontSize: '14px',
  },
  headerActions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '10px',
    alignItems: 'center',
  },
  checkboxLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '13px',
    color: '#334155',
    cursor: 'pointer',
  },
  tabBar: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px',
    marginBottom: '16px',
  },
  tabBtn: {
    backgroundColor: '#ffffff',
    color: '#334155',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    padding: '9px 16px',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  tabBtnActive: {
    backgroundColor: '#2563eb',
    color: '#ffffff',
    borderColor: '#2563eb',
  },
  banner: {
    padding: '12px 16px',
    borderRadius: '10px',
    marginBottom: '16px',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '12px',
    fontSize: '14px',
    fontWeight: 500,
  },
  bannerSuccess: {
    backgroundColor: '#dcfce7',
    color: '#166534',
    border: '1px solid #86efac',
  },
  bannerWarn: {
    backgroundColor: '#fef3c7',
    color: '#92400e',
    border: '1px solid #fcd34d',
  },
  bannerClose: {
    background: 'transparent',
    border: 'none',
    fontSize: '15px',
    fontWeight: 700,
    cursor: 'pointer',
    color: 'inherit',
  },
  card: {
    backgroundColor: '#ffffff',
    padding: '20px 24px',
    borderRadius: '12px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
    marginBottom: '20px',
  },
  sectionTitle: {
    margin: '0 0 16px',
    fontSize: '18px',
    fontWeight: 600,
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '14px',
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  label: {
    fontSize: '13px',
    fontWeight: 600,
    color: '#334155',
  },
  input: {
    padding: '9px 12px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '14px',
    backgroundColor: '#ffffff',
    color: '#0f172a',
  },
  textarea: {
    padding: '9px 12px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '14px',
    backgroundColor: '#ffffff',
    color: '#0f172a',
    fontFamily: 'inherit',
    resize: 'vertical',
  },
  formActions: {
    marginTop: '16px',
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '10px',
  },
  primaryBtn: {
    backgroundColor: '#2563eb',
    color: '#ffffff',
    border: 'none',
    borderRadius: '8px',
    padding: '10px 18px',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  importBtn: {
    backgroundColor: '#0f766e',
    color: '#ffffff',
    border: 'none',
    borderRadius: '8px',
    padding: '10px 14px',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  secondaryBtn: {
    backgroundColor: '#e2e8f0',
    color: '#0f172a',
    border: 'none',
    borderRadius: '8px',
    padding: '10px 14px',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  excelBtn: {
    backgroundColor: '#15803d',
    color: '#ffffff',
    border: 'none',
    borderRadius: '8px',
    padding: '10px 14px',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  iconBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
  },
  signOutBtn: {
    backgroundColor: '#ffffff',
    color: '#b91c1c',
    border: '1px solid #fecaca',
    borderRadius: '8px',
    padding: '10px 14px',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  errorText: {
    color: '#b91c1c',
    fontSize: '13px',
    margin: 0,
  },
  filterBar: {
    backgroundColor: '#ffffff',
    padding: '16px 24px',
    borderRadius: '12px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '14px',
    marginBottom: '20px',
  },
  emptyText: {
    color: '#64748b',
    margin: 0,
  },
  tableWrap: {
    overflowX: 'auto',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: '14px',
  },
  th: {
    textAlign: 'left',
    padding: '10px 12px',
    borderBottom: '2px solid #e2e8f0',
    color: '#334155',
    fontWeight: 700,
    whiteSpace: 'nowrap',
  },
  td: {
    padding: '10px 12px',
    borderBottom: '1px solid #e2e8f0',
    verticalAlign: 'top',
  },
  subMeta: {
    fontSize: '12px',
    color: '#64748b',
    marginTop: '2px',
  },
  badge: {
    display: 'inline-block',
    marginTop: '4px',
    padding: '2px 8px',
    borderRadius: '999px',
    fontSize: '11px',
    fontWeight: 700,
  },
  statusSelect: {
    padding: '6px 8px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    fontSize: '13px',
    backgroundColor: '#ffffff',
  },
  rowActions: {
    display: 'flex',
    gap: '6px',
  },
  editBtn: {
    backgroundColor: '#f59e0b',
    color: '#ffffff',
    border: 'none',
    borderRadius: '6px',
    padding: '6px 10px',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  deleteBtn: {
    backgroundColor: '#ef4444',
    color: '#ffffff',
    border: 'none',
    borderRadius: '6px',
    padding: '6px 10px',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
  },
};