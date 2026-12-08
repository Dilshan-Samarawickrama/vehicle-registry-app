import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from './supabaseClient';

const EXPORT_HEADERS = [
  'Plate Number',
  'Vehicle Type',
  'Make & Model',
  'Year',
  'Chassis Number',
  'Engine Number',
  'Insurance Expiry Date',
  'Insurance Status',
  'Revenue License Expiry Date',
  'Revenue License Status',
  'Driver / Owner',
  'Status',
  'Added Date',
];

function formatDisplayDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${String(dateStr).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(dateStr) : d.toLocaleDateString();
}

function getCurrentMonthYm() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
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
  insuranceExpiry: '',
  revenueLicenseExpiry: '',
  driverName: '',
  status: 'Active',
};

const emptyFuelForm = {
  vehicleId: '',
  fuelDate: new Date().toISOString().slice(0, 10),
  liters: '',
  cost: '',
  odometerKm: '',
  stationOrNotes: '',
};

const emptyOdometerForm = {
  vehicleId: '',
  readingMonth: getCurrentMonthYm(),
  odometerKm: '',
  submittedByName: '',
  notes: '',
};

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
  const [dataLoading, setDataLoading] = useState(false);

  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const [fuelForm, setFuelForm] = useState(emptyFuelForm);
  const [fuelSubmitting, setFuelSubmitting] = useState(false);

  const [odoForm, setOdoForm] = useState(emptyOdometerForm);
  const [odoSubmitting, setOdoSubmitting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [expiryFilter, setExpiryFilter] = useState('All');
  const [overwriteDuplicates, setOverwriteDuplicates] = useState(false);
  const [importBanner, setImportBanner] = useState(null);

  const fileInputRef = useRef(null);

  const canManageVehicles = userRole === 'manager';
  const canManageFuel = userRole === 'manager' || userRole === 'supervisor';
  const canSubmitOdometer =
    userRole === 'manager' || userRole === 'supervisor' || userRole === 'driver';

  const loadAllData = useCallback(async (activeSession) => {
    if (!activeSession?.user) {
      setUserRole(null);
      setVehicles([]);
      setFuelLogs([]);
      setOdometerReadings([]);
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

      const [vehiclesRes, fuelRes, odoRes] = await Promise.all([
        supabase.from('vehicles').select('*').order('id', { ascending: false }),
        supabase
          .from('fuel_logs')
          .select('*')
          .order('fuel_date', { ascending: false })
          .order('id', { ascending: false }),
        supabase
          .from('monthly_odometer_readings')
          .select('*')
          .order('reading_month', { ascending: false })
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

      if (mappedVehicles.length > 0) {
        const firstId = String(mappedVehicles[0].id);
        setFuelForm((prev) => ({
          ...prev,
          vehicleId: prev.vehicleId || firstId,
        }));
        setOdoForm((prev) => ({
          ...prev,
          vehicleId: prev.vehicleId || firstId,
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
    setEditingId(null);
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
    if (!canManageVehicles) return;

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

    const vid = Number(fuelForm.vehicleId);
    const litersNum = Number(fuelForm.liters);
    const costNum = Number(fuelForm.cost);

    if (!vid || Number.isNaN(litersNum) || litersNum <= 0) {
      alert('Please select a vehicle and enter valid fuel liters.');
      return;
    }

    setFuelSubmitting(true);
    try {
      const payload = {
        vehicle_id: vid,
        fuel_date: fuelForm.fuelDate || new Date().toISOString().slice(0, 10),
        liters: litersNum,
        cost: Number.isNaN(costNum) ? 0 : costNum,
        odometer_km:
          fuelForm.odometerKm !== '' ? Number(fuelForm.odometerKm) : null,
        station_or_notes: fuelForm.stationOrNotes.trim() || null,
        logged_by: session?.user?.id || null,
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

      setFuelLogs((prev) => [data, ...prev]);
      setFuelForm((prev) => ({
        ...emptyFuelForm,
        vehicleId: prev.vehicleId,
      }));
    } finally {
      setFuelSubmitting(false);
    }
  };

  const handleDeleteFuelLog = async (id) => {
    if (!canManageFuel) return;
    const { error } = await supabase.from('fuel_logs').delete().eq('id', id);
    if (error) {
      alert(`Could not delete fuel log: ${error.message}`);
      return;
    }
    setFuelLogs((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSaveOdometerReading = async (e) => {
    e.preventDefault();
    if (!canSubmitOdometer) return;

    const vid = Number(odoForm.vehicleId);
    const kmNum = Number(odoForm.odometerKm);
    const monthStr = odoForm.readingMonth.trim();

    if (!vid || !/^\d{4}-(0[1-9]|1[0-2])$/.test(monthStr)) {
      alert('Please choose a vehicle and valid month (YYYY-MM).');
      return;
    }
    if (Number.isNaN(kmNum) || kmNum < 0) {
      alert('Please enter a valid odometer reading in km.');
      return;
    }

    setOdoSubmitting(true);
    try {
      const payload = {
        vehicle_id: vid,
        reading_month: monthStr,
        odometer_km: kmNum,
        submitted_by_name:
          odoForm.submittedByName.trim() || session?.user?.email || '',
        submitted_by: session?.user?.id || null,
        notes: odoForm.notes.trim() || null,
      };

      const { data, error } = await supabase
        .from('monthly_odometer_readings')
        .upsert(payload, { onConflict: 'vehicle_id,reading_month' })
        .select()
        .single();

      if (error) {
        alert(`Could not save monthly odometer reading: ${error.message}`);
        return;
      }

      setOdometerReadings((prev) => {
        const filtered = prev.filter(
          (r) =>
            !(
              r.vehicle_id === data.vehicle_id &&
              r.reading_month === data.reading_month
            )
        );
        return [data, ...filtered].sort((a, b) =>
          b.reading_month.localeCompare(a.reading_month)
        );
      });

      setOdoForm((prev) => ({
        ...prev,
        odometerKm: '',
        notes: '',
      }));
    } finally {
      setOdoSubmitting(false);
    }
  };

  const vehicleById = new Map(vehicles.map((v) => [v.id, v]));

  const filteredVehicles = vehicles.filter((v) => {
    const q = searchQuery.toLowerCase();
    const matchesText =
      v.plateNumber.toLowerCase().includes(q) ||
      v.makeModel.toLowerCase().includes(q) ||
      v.driverName.toLowerCase().includes(q) ||
      v.vehicleType.toLowerCase().includes(q) ||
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

  const totalFuelLiters = fuelLogs.reduce(
    (sum, item) => sum + Number(item.liters || 0),
    0
  );
  const totalFuelCost = fuelLogs.reduce(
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
    const dateStamp = new Date().toISOString().slice(0, 10);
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
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerFileDownload(blob, `vehicle-registry-${dateStamp}.xls`);
  };

  const handleDownloadTemplate = () => {
    const templateHeaders = [
      'Plate Number',
      'Vehicle Type',
      'Make & Model',
      'Year',
      'Chassis Number',
      'Engine Number',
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

          <form onSubmit={handleLogin} style={styles.loginForm}>
            <div style={styles.field}>
              <label style={styles.label}>Email</label>
              <input
                style={styles.input}
                type="email"
                required
                autoComplete="email"
                placeholder="you@company.com"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
              />
            </div>

            <div style={styles.field}>
              <label style={styles.label}>Password</label>
              <input
                style={styles.input}
                type="password"
                required
                autoComplete="current-password"
                placeholder="••••••••"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
              />
            </div>

            {authError && <p style={styles.errorText}>{authError}</p>}

            <button
              type="submit"
              disabled={signingIn}
              style={{
                ...styles.primaryBtn,
                width: '100%',
                opacity: signingIn ? 0.7 : 1,
              }}
            >
              {signingIn ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const roleLabelMap = {
    manager: 'MANAGER (Full Access)',
    supervisor: 'SUPERVISOR (Fuel & Mileage)',
    driver: 'DRIVER (Monthly Mileage)',
    ops: 'OPS (View & Export Only)',
  };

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
                  backgroundColor: canManageVehicles ? '#dbeafe' : '#f1f5f9',
                  color: canManageVehicles ? '#1e40af' : '#334155',
                }}
              >
                {roleLoading
                  ? 'LOADING ROLE...'
                  : roleLabelMap[userRole] || 'NO ROLE ASSIGNED'}
              </span>
            </div>
            <p style={styles.subtitle}>
              {session.user.email} | Total: <strong>{vehicles.length}</strong> |
              Showing: <strong>{filteredVehicles.length}</strong> | Expiry
              Alerts:{' '}
              <strong style={{ color: alertCount > 0 ? '#b91c1c' : '#166534' }}>
                {alertCount}
              </strong>
            </p>
          </div>

          <div style={styles.exportGroup}>
            {canManageVehicles && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xls,text/csv"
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
              </>
            )}
            <button
              type="button"
              onClick={handleDownloadTemplate}
              style={styles.exportBtn}
            >
              Download Template
            </button>
            <button
              type="button"
              onClick={handleDownloadCSV}
              disabled={filteredVehicles.length === 0}
              style={{
                ...styles.exportBtn,
                opacity: filteredVehicles.length === 0 ? 0.5 : 1,
                cursor: filteredVehicles.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              Download CSV
            </button>
            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={filteredVehicles.length === 0}
              style={{
                ...styles.excelBtn,
                opacity: filteredVehicles.length === 0 ? 0.5 : 1,
                cursor: filteredVehicles.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              Download Excel (.xls)
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              style={styles.secondaryBtn}
            >
              Sign Out
            </button>
          </div>
        </header>

        <div style={styles.tabBar}>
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
            Monthly Odometer ({odometerReadings.length})
          </button>
        </div>

        {canManageVehicles && activeTab === 'vehicles' && (
          <div style={styles.importOptionsBar}>
            <label style={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={overwriteDuplicates}
                onChange={(e) => setOverwriteDuplicates(e.target.checked)}
              />
              Overwrite existing vehicles when Plate Number matches on import
            </label>
          </div>
        )}

        {importBanner && (
          <div
            style={{
              ...styles.banner,
              backgroundColor:
                importBanner.type === 'success' ? '#dcfce7' : '#fef3c7',
              color: importBanner.type === 'success' ? '#166534' : '#92400e',
            }}
          >
            <span>{importBanner.text}</span>
            <button
              type="button"
              onClick={() => setImportBanner(null)}
              style={styles.bannerClose}
            >
              ×
            </button>
          </div>
        )}

        {activeTab === 'vehicles' && (
          <>
            {canManageVehicles && (
              <section style={styles.card}>
                <h2 style={styles.sectionTitle}>
                  {editingId ? 'Edit Vehicle' : 'Add New Vehicle'}
                </h2>
                <form onSubmit={handleSaveVehicle} style={styles.formGrid}>
                  <div style={styles.field}>
                    <label style={styles.label}>Registration / Plate No. *</label>
                    <input
                      style={styles.input}
                      type="text"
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
                      <option value="SUV">SUV</option>
                      <option value="Motorbike">Motorbike</option>
                      <option value="Heavy Machinery">Heavy Machinery</option>
                    </select>
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Make &amp; Model *</label>
                    <input
                      style={styles.input}
                      type="text"
                      name="makeModel"
                      placeholder="e.g., Isuzu Elf / Toyota Hilux"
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
                      placeholder="e.g., 2023"
                      min="1980"
                      max="2027"
                      value={form.year}
                      onChange={handleChange}
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Chassis Number</label>
                    <input
                      style={styles.input}
                      type="text"
                      name="chassisNumber"
                      placeholder="e.g., NKR85-7012345"
                      value={form.chassisNumber}
                      onChange={handleChange}
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Engine Number</label>
                    <input
                      style={styles.input}
                      type="text"
                      name="engineNumber"
                      placeholder="e.g., 4JJ1-892341"
                      value={form.engineNumber}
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
                    <label style={styles.label}>Revenue License Expiry Date</label>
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
                      type="text"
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

                  <div style={styles.formActions}>
                    <button
                      type="submit"
                      disabled={submitting}
                      style={{
                        ...styles.primaryBtn,
                        opacity: submitting ? 0.7 : 1,
                      }}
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
                  </div>
                </form>
              </section>
            )}

            <section style={styles.card}>
              <div style={styles.filterGrid}>
                <div style={styles.field}>
                  <label style={styles.label}>Search</label>
                  <input
                    style={styles.input}
                    type="text"
                    placeholder="Search plate, make/model, driver, type, chassis, engine..."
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
                    <option value="Alert">Expired or Due (&le;30d)</option>
                    <option value="Expired">Expired Only</option>
                    <option value="Soon">Due Within 30 Days</option>
                  </select>
                </div>
              </div>
            </section>

            <section style={styles.card}>
              <h2 style={styles.sectionTitle}>Registered Vehicles</h2>

              {dataLoading ? (
                <p style={styles.subtitle}>Loading vehicles...</p>
              ) : filteredVehicles.length === 0 ? (
                <p style={styles.subtitle}>No matching vehicles found.</p>
              ) : (
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Plate No.</th>
                        <th style={styles.th}>Type</th>
                        <th style={styles.th}>Make &amp; Model</th>
                        <th style={styles.th}>Year</th>
                        <th style={styles.th}>Chassis / Engine</th>
                        <th style={styles.th}>Insurance Expiry</th>
                        <th style={styles.th}>Revenue License Expiry</th>
                        <th style={styles.th}>Driver / Owner</th>
                        <th style={styles.th}>Status</th>
                        {canManageVehicles && <th style={styles.th}>Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredVehicles.map((v) => {
                        const insStatus = getExpiryStatus(v.insuranceExpiry);
                        const revStatus = getExpiryStatus(v.revenueLicenseExpiry);

                        return (
                          <tr key={v.id} style={styles.tr}>
                            <td style={styles.td}>
                              <strong>{v.plateNumber}</strong>
                            </td>
                            <td style={styles.td}>{v.vehicleType}</td>
                            <td style={styles.td}>{v.makeModel}</td>
                            <td style={styles.td}>{v.year || '—'}</td>
                            <td style={styles.td}>
                              <div>{v.chassisNumber || '—'}</div>
                              <div style={styles.subMeta}>
                                {v.engineNumber || ''}
                              </div>
                            </td>
                            <td style={styles.td}>
                              <div>
                                {formatDisplayDate(v.insuranceExpiry) || '—'}
                              </div>
                              <span
                                style={{
                                  ...styles.badge,
                                  ...getToneStyle(insStatus.tone),
                                }}
                              >
                                {insStatus.label}
                              </span>
                            </td>
                            <td style={styles.td}>
                              <div>
                                {formatDisplayDate(v.revenueLicenseExpiry) || '—'}
                              </div>
                              <span
                                style={{
                                  ...styles.badge,
                                  ...getToneStyle(revStatus.tone),
                                }}
                              >
                                {revStatus.label}
                              </span>
                            </td>
                            <td style={styles.td}>
                              {v.driverName || 'Unassigned'}
                            </td>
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
                                <div style={styles.actionRow}>
                                  <button
                                    type="button"
                                    onClick={() => handleStartEdit(v)}
                                    style={styles.editBtn}
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(v.id)}
                                    style={styles.deleteBtn}
                                  >
                                    Delete
                                  </button>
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
            </section>
          </>
        )}

        {activeTab === 'fuel' && (
          <>
            {canManageFuel && (
              <section style={styles.card}>
                <h2 style={styles.sectionTitle}>Log Fuel Refill</h2>
                <form onSubmit={handleAddFuelLog} style={styles.formGrid}>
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
                        <option key={v.id} value={v.id}>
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
                      placeholder="e.g., 15000"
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
                      min="0"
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
                      type="text"
                      placeholder="Station or trip note"
                      value={fuelForm.stationOrNotes}
                      onChange={(e) =>
                        setFuelForm((prev) => ({
                          ...prev,
                          stationOrNotes: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div style={styles.formActions}>
                    <button
                      type="submit"
                      disabled={fuelSubmitting}
                      style={{
                        ...styles.primaryBtn,
                        opacity: fuelSubmitting ? 0.7 : 1,
                      }}
                    >
                      {fuelSubmitting ? 'Saving...' : 'Save Fuel Log'}
                    </button>
                  </div>
                </form>
              </section>
            )}

            <section style={styles.card}>
              <h2 style={styles.sectionTitle}>
                Fuel Logs ({totalFuelLiters.toFixed(2)} L | Total Cost:{' '}
                {totalFuelCost.toFixed(2)})
              </h2>
              {fuelLogs.length === 0 ? (
                <p style={styles.subtitle}>No fuel logs recorded yet.</p>
              ) : (
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Date</th>
                        <th style={styles.th}>Vehicle</th>
                        <th style={styles.th}>Liters</th>
                        <th style={styles.th}>Cost</th>
                        <th style={styles.th}>Odometer (km)</th>
                        <th style={styles.th}>Station / Notes</th>
                        {canManageFuel && <th style={styles.th}>Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {fuelLogs.map((log) => {
                        const veh = vehicleById.get(log.vehicle_id);
                        return (
                          <tr key={log.id} style={styles.tr}>
                            <td style={styles.td}>
                              {formatDisplayDate(log.fuel_date)}
                            </td>
                            <td style={styles.td}>
                              {veh
                                ? `${veh.plateNumber} (${veh.makeModel})`
                                : `Vehicle #${log.vehicle_id}`}
                            </td>
                            <td style={styles.td}>
                              {Number(log.liters).toFixed(2)} L
                            </td>
                            <td style={styles.td}>
                              {Number(log.cost).toFixed(2)}
                            </td>
                            <td style={styles.td}>
                              {log.odometer_km != null ? log.odometer_km : '—'}
                            </td>
                            <td style={styles.td}>
                              {log.station_or_notes || '—'}
                            </td>
                            {canManageFuel && (
                              <td style={styles.td}>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFuelLog(log.id)}
                                  style={styles.deleteBtn}
                                >
                                  Delete
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}

        {activeTab === 'odometer' && (
          <>
            {canSubmitOdometer && (
              <section style={styles.card}>
                <h2 style={styles.sectionTitle}>
                  Submit Monthly Odometer Reading
                </h2>
                <form
                  onSubmit={handleSaveOdometerReading}
                  style={styles.formGrid}
                >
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
                        <option key={v.id} value={v.id}>
                          {v.plateNumber} — {v.makeModel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Month (YYYY-MM) *</label>
                    <input
                      style={styles.input}
                      type="month"
                      value={odoForm.readingMonth}
                      onChange={(e) =>
                        setOdoForm((prev) => ({
                          ...prev,
                          readingMonth: e.target.value,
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
                      placeholder="e.g., 55000"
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
                    <label style={styles.label}>Submitted By</label>
                    <input
                      style={styles.input}
                      type="text"
                      placeholder={session.user.email}
                      value={odoForm.submittedByName}
                      onChange={(e) =>
                        setOdoForm((prev) => ({
                          ...prev,
                          submittedByName: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div style={styles.field}>
                    <label style={styles.label}>Notes</label>
                    <input
                      style={styles.input}
                      type="text"
                      placeholder="Optional note"
                      value={odoForm.notes}
                      onChange={(e) =>
                        setOdoForm((prev) => ({
                          ...prev,
                          notes: e.target.value,
                        }))
                      }
                    />
                  </div>

                  <div style={styles.formActions}>
                    <button
                      type="submit"
                      disabled={odoSubmitting}
                      style={{
                        ...styles.primaryBtn,
                        opacity: odoSubmitting ? 0.7 : 1,
                      }}
                    >
                      {odoSubmitting ? 'Saving...' : 'Save Reading'}
                    </button>
                  </div>
                </form>
              </section>
            )}

            <section style={styles.card}>
              <h2 style={styles.sectionTitle}>Monthly Odometer Readings</h2>
              {odometerReadings.length === 0 ? (
                <p style={styles.subtitle}>
                  No monthly odometer readings submitted yet.
                </p>
              ) : (
                <div style={styles.tableWrap}>
                  <table style={styles.table}>
                    <thead>
                      <tr>
                        <th style={styles.th}>Month</th>
                        <th style={styles.th}>Vehicle</th>
                        <th style={styles.th}>Odometer (km)</th>
                        <th style={styles.th}>Submitted By</th>
                        <th style={styles.th}>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {odometerReadings.map((rec) => {
                        const veh = vehicleById.get(rec.vehicle_id);
                        return (
                          <tr key={rec.id} style={styles.tr}>
                            <td style={styles.td}>
                              <strong>{rec.reading_month}</strong>
                            </td>
                            <td style={styles.td}>
                              {veh
                                ? `${veh.plateNumber} (${veh.makeModel})`
                                : `Vehicle #${rec.vehicle_id}`}
                            </td>
                            <td style={styles.td}>
                              {Number(rec.odometer_km).toLocaleString()} km
                            </td>
                            <td style={styles.td}>
                              {rec.submitted_by_name || '—'}
                            </td>
                            <td style={styles.td}>{rec.notes || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: '100vh',
    backgroundColor: '#f8fafc',
    color: '#0f172a',
    fontFamily:
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    padding: '24px 16px',
  },
  container: {
    maxWidth: '1280px',
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
  },
  authCard: {
    maxWidth: '420px',
    margin: '60px auto',
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    padding: '24px',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.06)',
  },
  loginForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    marginTop: '16px',
  },
  header: {
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    padding: '20px',
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '16px',
  },
  titleRow: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '10px',
  },
  title: {
    margin: 0,
    fontSize: '24px',
    fontWeight: 700,
  },
  subtitle: {
    margin: '6px 0 0',
    color: '#475569',
    fontSize: '14px',
  },
  roleBadge: {
    fontSize: '12px',
    fontWeight: 600,
    padding: '4px 10px',
    borderRadius: '999px',
  },
  exportGroup: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px',
    alignItems: 'center',
  },
  tabBar: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px',
  },
  tabBtn: {
    padding: '9px 16px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    backgroundColor: '#ffffff',
    color: '#334155',
    fontWeight: 600,
    fontSize: '13px',
    cursor: 'pointer',
  },
  tabBtnActive: {
    backgroundColor: '#2563eb',
    borderColor: '#2563eb',
    color: '#ffffff',
  },
  importOptionsBar: {
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '10px',
    padding: '10px 16px',
  },
  checkboxLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '13px',
    color: '#334155',
    cursor: 'pointer',
  },
  banner: {
    borderRadius: '10px',
    padding: '12px 16px',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontSize: '14px',
    fontWeight: 500,
  },
  bannerClose: {
    background: 'transparent',
    border: 'none',
    fontSize: '18px',
    lineHeight: 1,
    cursor: 'pointer',
    color: 'inherit',
  },
  card: {
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    padding: '20px',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.04)',
  },
  sectionTitle: {
    margin: '0 0 16px',
    fontSize: '18px',
    fontWeight: 600,
  },
  formGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
    gap: '14px',
    alignItems: 'end',
  },
  filterGrid: {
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
    padding: '9px 11px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '14px',
    backgroundColor: '#ffffff',
    color: '#0f172a',
  },
  formActions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px',
    alignItems: 'center',
  },
  primaryBtn: {
    padding: '9px 16px',
    borderRadius: '8px',
    border: 'none',
    backgroundColor: '#2563eb',
    color: '#ffffff',
    fontWeight: 600,
    fontSize: '14px',
    cursor: 'pointer',
  },
  secondaryBtn: {
    padding: '9px 14px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    backgroundColor: '#ffffff',
    color: '#334155',
    fontWeight: 600,
    fontSize: '13px',
    cursor: 'pointer',
  },
  importBtn: {
    padding: '9px 14px',
    borderRadius: '8px',
    border: 'none',
    backgroundColor: '#0f766e',
    color: '#ffffff',
    fontWeight: 600,
    fontSize: '13px',
    cursor: 'pointer',
  },
  exportBtn: {
    padding: '9px 14px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    backgroundColor: '#f8fafc',
    color: '#0f172a',
    fontWeight: 600,
    fontSize: '13px',
    cursor: 'pointer',
  },
  excelBtn: {
    padding: '9px 14px',
    borderRadius: '8px',
    border: 'none',
    backgroundColor: '#15803d',
    color: '#ffffff',
    fontWeight: 600,
    fontSize: '13px',
    cursor: 'pointer',
  },
  tableWrap: {
    overflowX: 'auto',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: '13px',
  },
  th: {
    textAlign: 'left',
    padding: '10px 12px',
    borderBottom: '2px solid #e2e8f0',
    color: '#475569',
    fontWeight: 700,
    whiteSpace: 'nowrap',
  },
  tr: {
    borderBottom: '1px solid #f1f5f9',
  },
  td: {
    padding: '10px 12px',
    verticalAlign: 'middle',
  },
  subMeta: {
    fontSize: '12px',
    color: '#64748b',
  },
  badge: {
    display: 'inline-block',
    marginTop: '4px',
    padding: '2px 8px',
    borderRadius: '999px',
    fontSize: '11px',
    fontWeight: 600,
  },
  statusSelect: {
    padding: '6px 8px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    fontSize: '12px',
    backgroundColor: '#ffffff',
  },
  actionRow: {
    display: 'flex',
    gap: '6px',
    alignItems: 'center',
  },
  editBtn: {
    padding: '6px 10px',
    borderRadius: '6px',
    border: '1px solid #93c5fd',
    backgroundColor: '#eff6ff',
    color: '#1d4ed8',
    fontWeight: 600,
    fontSize: '12px',
    cursor: 'pointer',
  },
  deleteBtn: {
    padding: '6px 10px',
    borderRadius: '6px',
    border: '1px solid #fecaca',
    backgroundColor: '#fef2f2',
    color: '#b91c1c',
    fontWeight: 600,
    fontSize: '12px',
    cursor: 'pointer',
  },
  errorText: {
    margin: 0,
    color: '#b91c1c',
    fontSize: '13px',
    fontWeight: 500,
  },
};