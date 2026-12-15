import React, { useMemo, useState } from 'react';
import { supabase } from './supabaseClient';

export const VEHICLE_FIELDS = [
  { key: 'plate_number', label: 'Plate Number', type: 'text', placeholder: 'e.g., WP CAA-1234', required: true },
  { key: 'vehicle_type', label: 'Vehicle Type', type: 'select', options: ['Truck','Tipper','24ft Lorry','20ft Lorry','16.5 Lorry','14.5 Lorry','10.5 Lorry','Prime Mover','Trailer','6W Bowser','10W Bowser','Folk Lift','Wheel Loader','Van','Car','Bus','Motorcycle','Three-Wheeler','Other'] },
  { key: 'make', label: 'Make', type: 'text', placeholder: 'e.g., Toyota' },
  { key: 'model', label: 'Model', type: 'text', placeholder: 'e.g., Hilux' },
  { key: 'year', label: 'Year', type: 'number', placeholder: 'e.g., 2022' },
  { key: 'chassis_number', label: 'Chassis Number', type: 'text', placeholder: 'e.g., MROFR22G00123456' },
  { key: 'engine_number', label: 'Engine Number', type: 'text', placeholder: 'e.g., 2KD-7654321' },
  { key: 'allocated_operation', label: 'Allocated Operation', type: 'text', placeholder: 'e.g., Colombo - Kandy Distribution' },
  { key: 'insurance_expiry_date', label: 'Insurance Expiry Date', type: 'date' },
  { key: 'revenue_licence_expiry_date', label: 'Revenue Licence Expiry Date', type: 'date' },
  { key: 'driver', label: 'Driver', type: 'text', placeholder: 'e.g., Nimal Perera' },
  { key: 'owner', label: 'Owner', type: 'text', placeholder: 'e.g., Lanka Logistics (Pvt) Ltd' },
  { key: 'serial_number', label: 'Serial Number', type: 'text', placeholder: 'e.g., SN-00192' },
];

export const VEHICLE_STATUS_OPTIONS = ['Active', 'In Maintenance', 'Inactive'];

export const EMPTY_VEHICLE_FORM = {
  plate_number: '',
  vehicle_type: 'Truck',
  make: '',
  model: '',
  year: '',
  chassis_number: '',
  engine_number: '',
  allocated_operation: '',
  insurance_expiry_date: '',
  revenue_licence_expiry_date: '',
  driver: '',
  owner: '',
  serial_number: '',
  status: 'Active',
};

function normalizeStatusValue(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('maint')) return 'In Maintenance';
  if (s.includes('inact')) return 'Inactive';
  return 'Active';
}

function cleanDateOrNull(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed.slice(0, 10) : null;
}

function defaultGetExpiryStatus(dateStr) {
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

function defaultGetToneStyle(tone) {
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

export function mapDbRowToVehicle(row) {
  const insDate = row.insurance_expiry_date || row.insurance_expiry || '';
  const revDate =
    row.revenue_licence_expiry_date || row.revenue_license_expiry || '';
  const driverVal = row.driver || row.driver_name || '';

  return {
    id: row.id,
    plate_number: row.plate_number || '',
    vehicle_type: row.vehicle_type || 'Truck',
    make: row.make || '',
    model: row.model || '',
    year: row.year ? String(row.year) : '',
    chassis_number: row.chassis_number || '',
    engine_number: row.engine_number || '',
    allocated_operation: row.allocated_operation || '',
    insurance_expiry_date: insDate ? String(insDate).slice(0, 10) : '',
    revenue_licence_expiry_date: revDate ? String(revDate).slice(0, 10) : '',
    driver: driverVal,
    owner: row.owner || '',
    serial_number: row.serial_number || '',
    status: normalizeStatusValue(row.status),
    created_at: row.created_at || '',
  };
}

export function buildVehiclePayload(formData) {
  const insDate = cleanDateOrNull(
    formData.insurance_expiry_date ?? formData.insuranceExpiry
  );
  const revDate = cleanDateOrNull(
    formData.revenue_licence_expiry_date ?? formData.revenueLicenseExpiry
  );
  const driverVal =
    String(formData.driver ?? formData.driverName ?? '').trim() || null;

  return {
    plate_number: String(formData.plate_number || '').trim().toUpperCase(),
    vehicle_type: String(formData.vehicle_type || 'Truck').trim(),
    make: String(formData.make || '').trim() || null,
    model: String(formData.model || '').trim() || null,
    year: String(formData.year || '').trim() || null,
    chassis_number:
      String(formData.chassis_number || '').trim().toUpperCase() || null,
    engine_number:
      String(formData.engine_number || '').trim().toUpperCase() || null,
    allocated_operation:
      String(formData.allocated_operation || '').trim() || null,
    insurance_expiry_date: insDate,
    revenue_licence_expiry_date: revDate,
    driver: driverVal,
    owner: String(formData.owner || '').trim() || null,
    serial_number: String(formData.serial_number || '').trim() || null,
    status: normalizeStatusValue(formData.status),
  };
}

export default function VehicleRegistrySection({
  vehicles,
  setVehicles,
  canManage = true,
  canDelete = true,
  styles = {},
  getExpiryStatus = defaultGetExpiryStatus,
  getToneStyle = defaultGetToneStyle,
}) {
  const [form, setForm] = useState(EMPTY_VEHICLE_FORM);
  const [editingId, setEditingId] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const [filterField, setFilterField] = useState('all');
  const [filterValue, setFilterValue] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [expiryFilter, setExpiryFilter] = useState('All');

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleReset = () => {
    setForm(EMPTY_VEHICLE_FORM);
    setEditingId(null);
  };

  const handleEdit = (vehicle) => {
    setEditingId(vehicle.id);
    setForm(mapDbRowToVehicle(vehicle));
  };

  const handleStatusChange = async (id, newStatus) => {
    if (!canManage) return;
    const normalized = normalizeStatusValue(newStatus);

    const { data, error } = await supabase
      .from('vehicles')
      .update({ status: normalized })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      alert(`Could not update status: ${error.message}`);
      return;
    }

    const updated = mapDbRowToVehicle(data);
    setVehicles((prev) => prev.map((v) => (v.id === id ? { ...v, ...updated } : v)));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canManage) return;

    const cleanedPlate = String(form.plate_number || '').trim().toUpperCase();
    if (!cleanedPlate) {
      alert('Plate Number is required.');
      return;
    }

    const duplicate = vehicles.some(
      (v) =>
        String(v.plate_number || '').trim().toUpperCase() === cleanedPlate &&
        v.id !== editingId
    );
    if (duplicate) {
      alert(`Vehicle with Plate Number "${cleanedPlate}" already exists.`);
      return;
    }

    setSubmitting(true);
    try {
      const payload = buildVehiclePayload({ ...form, plate_number: cleanedPlate });

      if (editingId) {
        const { data, error } = await supabase
          .from('vehicles')
          .update(payload)
          .eq('id', editingId)
          .select()
          .single();

        if (error) {
          alert(`Failed to update vehicle: ${error.message}`);
          return;
        }

        const updated = mapDbRowToVehicle(data);
        setVehicles((prev) =>
          prev.map((v) => (v.id === editingId ? { ...v, ...updated } : v))
        );
        handleReset();
        return;
      }

      const { data, error } = await supabase
        .from('vehicles')
        .insert([payload])
        .select()
        .single();

      if (error) {
        alert(`Failed to add vehicle: ${error.message}`);
        return;
      }

      const created = mapDbRowToVehicle(data);
      setVehicles((prev) => [created, ...prev]);
      handleReset();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    if (!canDelete) return;
    const { error } = await supabase.from('vehicles').delete().eq('id', id);
    if (error) {
      alert(`Failed to delete vehicle: ${error.message}`);
      return;
    }
    if (editingId === id) {
      handleReset();
    }
    setVehicles((prev) => prev.filter((v) => v.id !== id));
  };

  const filteredVehicles = useMemo(() => {
    const query = String(filterValue || '').trim().toLowerCase();

    return vehicles.filter((vehicle) => {
      let matchesText = true;
      if (query) {
        if (filterField === 'all') {
          matchesText = VEHICLE_FIELDS.some(({ key }) =>
            String(vehicle[key] ?? '').toLowerCase().includes(query)
          );
        } else {
          matchesText = String(vehicle[filterField] ?? '')
            .toLowerCase()
            .includes(query);
        }
      }

      const currentStatus = normalizeStatusValue(vehicle.status);
      const matchesStatus =
        statusFilter === 'All' || currentStatus === statusFilter;

      const insTone = getExpiryStatus(
        vehicle.insurance_expiry_date || vehicle.insuranceExpiry
      ).tone;
      const revTone = getExpiryStatus(
        vehicle.revenue_licence_expiry_date || vehicle.revenueLicenseExpiry
      ).tone;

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
  }, [vehicles, filterField, filterValue, statusFilter, expiryFilter, getExpiryStatus]);

  const activeFieldLabel =
    filterField === 'all'
      ? 'all 13 fields'
      : VEHICLE_FIELDS.find((f) => f.key === filterField)?.label || filterField;

  return (
    <div>
      {canManage && (
        <form onSubmit={handleSubmit} style={styles.card}>
          <h2 style={styles.sectionTitle}>
            {editingId ? 'Edit Vehicle' : 'Add Vehicle'}
          </h2>

          <div style={styles.grid}>
            {VEHICLE_FIELDS.map((field) => (
              <div key={field.key} style={styles.field}>
                <label style={styles.label}>
                  {field.label}
                  {field.required ? ' *' : ''}
                </label>

                {field.type === 'select' ? (
                  <select
                    style={styles.input}
                    name={field.key}
                    value={form[field.key]}
                    onChange={handleInputChange}
                  >
                    {field.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    style={styles.input}
                    type={field.type}
                    name={field.key}
                    placeholder={field.placeholder || ''}
                    value={form[field.key]}
                    onChange={handleInputChange}
                    required={Boolean(field.required)}
                  />
                )}
              </div>
            ))}

            <div style={styles.field}>
              <label style={styles.label}>Status</label>
              <select
                style={styles.input}
                name="status"
                value={form.status}
                onChange={handleInputChange}
              >
                {VEHICLE_STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
            <button type="submit" style={styles.primaryBtn} disabled={submitting}>
              {submitting
                ? 'Saving...'
                : editingId
                ? 'Update Vehicle'
                : 'Add Vehicle'}
            </button>
            {editingId && (
              <button
                type="button"
                style={styles.secondaryBtn}
                onClick={handleReset}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      <div style={styles.filterBar}>
        <div style={styles.field}>
          <label style={styles.label}>Filter Field</label>
          <select
            style={styles.input}
            value={filterField}
            onChange={(e) => setFilterField(e.target.value)}
          >
            <option value="all">All Fields (13)</option>
            {VEHICLE_FIELDS.map((field) => (
              <option key={field.key} value={field.key}>
                {field.label}
              </option>
            ))}
          </select>
        </div>

        <div style={styles.field}>
          <label style={styles.label}>Filter Value</label>
          <input
            style={styles.input}
            type={
              filterField === 'insurance_expiry_date' ||
              filterField === 'revenue_licence_expiry_date'
                ? 'date'
                : 'text'
            }
            placeholder={`Filter by ${activeFieldLabel}...`}
            value={filterValue}
            onChange={(e) => setFilterValue(e.target.value)}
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
            {VEHICLE_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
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

        {(filterValue || statusFilter !== 'All' || expiryFilter !== 'All') && (
          <button
            type="button"
            style={styles.secondaryBtn}
            onClick={() => {
              setFilterValue('');
              setStatusFilter('All');
              setExpiryFilter('All');
            }}
          >
            Reset Filters
          </button>
        )}
      </div>

      <div style={styles.card}>
        <p>
          Showing <strong>{filteredVehicles.length}</strong> of{' '}
          <strong>{vehicles.length}</strong> vehicles
        </p>

        <div style={styles.tableWrap}>
          <table style={styles.table}>
            <thead>
              <tr>
                {VEHICLE_FIELDS.map((field) => (
                  <th key={field.key} style={styles.th}>
                    {field.label}
                  </th>
                ))}
                <th style={styles.th}>Status</th>
                {(canManage || canDelete) && <th style={styles.th}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {filteredVehicles.length === 0 ? (
                <tr>
                  <td
                    colSpan={VEHICLE_FIELDS.length + 1 + (canManage || canDelete ? 1 : 0)}
                    style={styles.td}
                  >
                    No matching vehicles found.
                  </td>
                </tr>
              ) : (
                filteredVehicles.map((vehicle) => {
                  const currentStatus = normalizeStatusValue(vehicle.status);
                  const ins = getExpiryStatus(
                    vehicle.insurance_expiry_date || vehicle.insuranceExpiry
                  );
                  const rev = getExpiryStatus(
                    vehicle.revenue_licence_expiry_date ||
                      vehicle.revenueLicenseExpiry
                  );

                  return (
                    <tr key={vehicle.id}>
                      {VEHICLE_FIELDS.map((field) => {
                        const val = vehicle[field.key];
                        if (field.key === 'insurance_expiry_date') {
                          return (
                            <td key={field.key} style={styles.td}>
                              <div>{val || '-'}</div>
                              <span
                                style={{
                                  ...styles.badge,
                                  ...getToneStyle(ins.tone),
                                }}
                              >
                                {ins.label}
                              </span>
                            </td>
                          );
                        }

                        if (field.key === 'revenue_licence_expiry_date') {
                          return (
                            <td key={field.key} style={styles.td}>
                              <div>{val || '-'}</div>
                              <span
                                style={{
                                  ...styles.badge,
                                  ...getToneStyle(rev.tone),
                                }}
                              >
                                {rev.label}
                              </span>
                            </td>
                          );
                        }

                        if (field.key === 'plate_number') {
                          return (
                            <td key={field.key} style={styles.td}>
                              <strong>{val || '-'}</strong>
                            </td>
                          );
                        }

                        return (
                          <td key={field.key} style={styles.td}>
                            {val || '-'}
                          </td>
                        );
                      })}

                      <td style={styles.td}>
                        {canManage ? (
                          <select
                            style={styles.statusSelect}
                            value={currentStatus}
                            onChange={(e) =>
                              handleStatusChange(vehicle.id, e.target.value)
                            }
                          >
                            {VEHICLE_STATUS_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span>{currentStatus}</span>
                        )}
                      </td>

                      {(canManage || canDelete) && (
                        <td style={styles.td}>
                          <div style={styles.rowActions}>
                            {canManage && (
                              <button
                                type="button"
                                style={styles.editBtn}
                                onClick={() => handleEdit(vehicle)}
                              >
                                Edit
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                style={styles.deleteBtn}
                                onClick={() => handleDelete(vehicle.id)}
                              >
                                Delete
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
