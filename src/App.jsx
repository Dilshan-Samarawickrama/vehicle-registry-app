import { useState, useEffect, useRef } from 'react';

const STORAGE_KEY = 'vehicle_registry_v2';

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

function getExpiryStatus(dateStr) {
  if (!dateStr) return { label: 'Not Set', tone: 'neutral' };

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const expiry = new Date(`${dateStr}T00:00:00`);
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
      'Added Date': v.createdAt || '',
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

// Parses RFC-4180 style CSV text (handles quoted commas and escaped quotes)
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

// Parses HTML table (.xls exported by this app) or TSV/CSV text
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

  // Fallback for tab-separated or comma-separated text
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
  if (!val) return '';
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

function normalizeStatus(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('maint')) return 'In Maintenance';
  if (s.includes('inact')) return 'Inactive';
  return 'Active';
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
      id: Date.now() + i,
      plateNumber: plate,
      vehicleType:
        colMap.vehicleType !== -1 && row[colMap.vehicleType]
          ? String(row[colMap.vehicleType]).trim()
          : 'Truck',
      makeModel: model,
      year:
        colMap.year !== -1 ? String(row[colMap.year] || '').trim() : '',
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
          ? normalizeDateInput(row[colMap.insuranceExpiry])
          : '',
      revenueLicenseExpiry:
        colMap.revenueLicenseExpiry !== -1
          ? normalizeDateInput(row[colMap.revenueLicenseExpiry])
          : '',
      driverName:
        colMap.driverName !== -1 && row[colMap.driverName]
          ? String(row[colMap.driverName]).trim()
          : 'Unassigned',
      status:
        colMap.status !== -1 ? normalizeStatus(row[colMap.status]) : 'Active',
      createdAt: new Date().toLocaleDateString(),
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

export default function App() {
  const [vehicles, setVehicles] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : [];
  });

  const [form, setForm] = useState(emptyForm);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [expiryFilter, setExpiryFilter] = useState('All');
  const [overwriteDuplicates, setOverwriteDuplicates] = useState(false);
  const [importBanner, setImportBanner] = useState(null);

  const fileInputRef = useRef(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(vehicles));
  }, [vehicles]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleAddVehicle = (e) => {
    e.preventDefault();
    const cleanedPlate = form.plateNumber.trim().toUpperCase();
    if (!cleanedPlate || !form.makeModel.trim()) return;

    const duplicate = vehicles.some((v) => v.plateNumber === cleanedPlate);
    if (duplicate) {
      alert(`Vehicle ${cleanedPlate} is already registered.`);
      return;
    }

    const newVehicle = {
      id: Date.now(),
      plateNumber: cleanedPlate,
      vehicleType: form.vehicleType,
      makeModel: form.makeModel.trim(),
      year: form.year.trim(),
      chassisNumber: form.chassisNumber.trim().toUpperCase(),
      engineNumber: form.engineNumber.trim().toUpperCase(),
      insuranceExpiry: form.insuranceExpiry,
      revenueLicenseExpiry: form.revenueLicenseExpiry,
      driverName: form.driverName.trim() || 'Unassigned',
      status: form.status,
      createdAt: new Date().toLocaleDateString(),
    };

    setVehicles((prev) => [newVehicle, ...prev]);
    setForm(emptyForm);
  };

  const handleDelete = (id) => {
    setVehicles((prev) => prev.filter((v) => v.id !== id));
  };

  const handleStatusChange = (id, newStatus) => {
    setVehicles((prev) =>
      prev.map((v) => (v.id === id ? { ...v, status: newStatus } : v))
    );
  };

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
    if (!file) return;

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

      let addedCount = 0;
      let updatedCount = 0;
      let skippedDuplicateCount = 0;

      setVehicles((prev) => {
        const nextList = [...prev];
        for (const incoming of items) {
          const existingIdx = nextList.findIndex(
            (v) => v.plateNumber === incoming.plateNumber
          );

          if (existingIdx !== -1) {
            if (overwriteDuplicates) {
              nextList[existingIdx] = {
                ...nextList[existingIdx],
                ...incoming,
                id: nextList[existingIdx].id,
              };
              updatedCount++;
            } else {
              skippedDuplicateCount++;
            }
          } else {
            nextList.unshift(incoming);
            addedCount++;
          }
        }
        return nextList;
      });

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

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        <header style={styles.header}>
          <div>
            <h1 style={styles.title}>Vehicle Registry &amp; Search</h1>
            <p style={styles.subtitle}>
              Total: <strong>{vehicles.length}</strong> | Showing:{' '}
              <strong>{filteredVehicles.length}</strong> | Expiry Alerts:{' '}
              <strong style={{ color: alertCount > 0 ? '#b91c1c' : '#166534' }}>
                {alertCount}
              </strong>
            </p>
          </div>

          <div style={styles.exportGroup}>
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
          </div>
        </header>

        {/* Import Options & Banner */}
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

        {/* Add Vehicle Form */}
        <section style={styles.card}>
          <h2 style={styles.sectionTitle}>Add New Vehicle</h2>
          <form onSubmit={handleAddVehicle} style={styles.formGrid}>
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
              <label style={styles.label}>Assigned Driver / Owner</label>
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

            <div style={styles.buttonRow}>
              <button type="submit" style={styles.primaryBtn}>
                + Save Vehicle
              </button>
            </div>
          </form>
        </section>

        {/* Search & Filter Bar */}
        <section style={styles.card}>
          <div style={styles.searchBar}>
            <input
              style={{ ...styles.input, flex: 1, minWidth: '220px' }}
              type="text"
              placeholder="Search plate, make/model, chassis, engine, or driver..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <select
              style={{ ...styles.input, width: '165px' }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="All">All Statuses</option>
              <option value="Active">Active</option>
              <option value="In Maintenance">In Maintenance</option>
              <option value="Inactive">Inactive</option>
            </select>
            <select
              style={{ ...styles.input, width: '185px' }}
              value={expiryFilter}
              onChange={(e) => setExpiryFilter(e.target.value)}
            >
              <option value="All">All Expiry Dates</option>
              <option value="Alert">Alerts (Expired / ≤30d)</option>
              <option value="Expired">Expired Only</option>
              <option value="Soon">Expiring Within 30d</option>
            </select>
            {(searchQuery || statusFilter !== 'All' || expiryFilter !== 'All') && (
              <button
                type="button"
                style={styles.secondaryBtn}
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('All');
                  setExpiryFilter('All');
                }}
              >
                Reset
              </button>
            )}
          </div>

          {/* Results Table */}
          {filteredVehicles.length === 0 ? (
            <p style={styles.emptyState}>
              {vehicles.length === 0
                ? 'No vehicles added yet. Use the form above or click Import CSV / XLS.'
                : 'No vehicles match your search or filter criteria.'}
            </p>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>Plate No.</th>
                    <th style={styles.th}>Vehicle &amp; Driver</th>
                    <th style={styles.th}>Chassis / Engine</th>
                    <th style={styles.th}>Insurance Expiry</th>
                    <th style={styles.th}>Revenue License</th>
                    <th style={styles.th}>Status</th>
                    <th style={styles.th}>Action</th>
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
                          <div style={styles.subText}>{v.vehicleType}</div>
                        </td>
                        <td style={styles.td}>
                          <div>
                            {v.makeModel} {v.year ? `(${v.year})` : ''}
                          </div>
                          <div style={styles.subText}>Driver: {v.driverName}</div>
                        </td>
                        <td style={styles.td}>
                          <div>Chassis: {v.chassisNumber || '—'}</div>
                          <div style={styles.subText}>
                            Engine: {v.engineNumber || '—'}
                          </div>
                        </td>
                        <td style={styles.td}>
                          <div>{v.insuranceExpiry || '—'}</div>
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
                          <div>{v.revenueLicenseExpiry || '—'}</div>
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
                          <select
                            value={v.status}
                            onChange={(e) =>
                              handleStatusChange(v.id, e.target.value)
                            }
                            style={{
                              ...styles.statusSelect,
                              backgroundColor:
                                v.status === 'Active'
                                  ? '#dcfce7'
                                  : v.status === 'In Maintenance'
                                  ? '#fef3c7'
                                  : '#fee2e2',
                              color:
                                v.status === 'Active'
                                  ? '#166534'
                                  : v.status === 'In Maintenance'
                                  ? '#92400e'
                                  : '#991b1b',
                            }}
                          >
                            <option value="Active">Active</option>
                            <option value="In Maintenance">In Maintenance</option>
                            <option value="Inactive">Inactive</option>
                          </select>
                        </td>
                        <td style={styles.td}>
                          <button
                            type="button"
                            onClick={() => handleDelete(v.id)}
                            style={styles.deleteBtn}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: '100vh',
    backgroundColor: '#f1f5f9',
    padding: '24px 16px',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    color: '#0f172a',
  },
  container: {
    maxWidth: '1140px',
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '12px',
  },
  title: {
    margin: 0,
    fontSize: '24px',
    fontWeight: 700,
  },
  subtitle: {
    margin: '4px 0 0 0',
    fontSize: '14px',
    color: '#475569',
  },
  exportGroup: {
    display: 'flex',
    gap: '8px',
    flexWrap: 'wrap',
  },
  importBtn: {
    padding: '9px 14px',
    backgroundColor: '#0f172a',
    color: '#ffffff',
    border: 'none',
    borderRadius: '6px',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  exportBtn: {
    padding: '9px 14px',
    backgroundColor: '#ffffff',
    color: '#0f172a',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    fontSize: '13px',
    fontWeight: 600,
  },
  excelBtn: {
    padding: '9px 14px',
    backgroundColor: '#15803d',
    color: '#ffffff',
    border: 'none',
    borderRadius: '6px',
    fontSize: '13px',
    fontWeight: 600,
  },
  importOptionsBar: {
    display: 'flex',
    justifyContent: 'flex-end',
  },
  checkboxLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '13px',
    color: '#334155',
    cursor: 'pointer',
  },
  banner: {
    padding: '10px 14px',
    borderRadius: '8px',
    fontSize: '13px',
    fontWeight: 600,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '12px',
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
    borderRadius: '10px',
    padding: '20px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
  },
  sectionTitle: {
    margin: '0 0 16px 0',
    fontSize: '17px',
    fontWeight: 600,
  },
  formGrid: {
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
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    fontSize: '14px',
    outline: 'none',
    backgroundColor: '#fff',
    color: '#0f172a',
  },
  buttonRow: {
    gridColumn: '1 / -1',
    display: 'flex',
    justifyContent: 'flex-end',
    marginTop: '4px',
  },
  primaryBtn: {
    padding: '10px 18px',
    backgroundColor: '#2563eb',
    color: '#ffffff',
    border: 'none',
    borderRadius: '6px',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  secondaryBtn: {
    padding: '9px 14px',
    backgroundColor: '#e2e8f0',
    color: '#1e293b',
    border: 'none',
    borderRadius: '6px',
    fontSize: '14px',
    cursor: 'pointer',
  },
  searchBar: {
    display: 'flex',
    gap: '10px',
    flexWrap: 'wrap',
    marginBottom: '16px',
  },
  tableWrapper: {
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
    color: '#475569',
    fontWeight: 600,
    whiteSpace: 'nowrap',
  },
  tr: {
    borderBottom: '1px solid #f1f5f9',
  },
  td: {
    padding: '10px 12px',
    verticalAlign: 'top',
  },
  subText: {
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
    fontWeight: 600,
  },
  statusSelect: {
    padding: '4px 8px',
    borderRadius: '999px',
    border: 'none',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  deleteBtn: {
    padding: '5px 10px',
    backgroundColor: '#fee2e2',
    color: '#b91c1c',
    border: 'none',
    borderRadius: '5px',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  emptyState: {
    textAlign: 'center',
    color: '#64748b',
    padding: '24px 0',
    margin: 0,
  },
};