import React, { useMemo, useState } from 'react';
import { supabase } from './supabaseClient';

export const VEHICLE_FIELDS = [
  { key: 'plate_number', label: 'Plate Number', type: 'text', placeholder: 'e.g., WP CAA-1234', required: true },
  { key: 'vehicle_type', label: 'Vehicle Type', type: 'select', options: ['Truck', 'Van', 'Car', 'Bus', 'Motorcycle', 'Three-Wheeler', 'Other'] },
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
};

function cleanDateOrNull(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed.slice(0, 10) : null;
}

export function mapDbRowToVehicle(row) {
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
    insurance_expiry_date: row.insurance_expiry_date
      ? String(row.insurance_expiry_date).slice(0, 10)
      : '',
    revenue_licence_expiry_date: row.revenue_licence_expiry_date
      ? String(row.revenue_licence_expiry_date).slice(0, 10)
      : '',
    driver: row.driver || '',
    owner: row.owner || '',
    serial_number: row.serial_number || '',
    created_at: row.created_at || '',
  };
}

export function buildVehiclePayload(formData) {
  return {
    plate_number: String(formData.plate_number || '').trim().toUpperCase(),
    vehicle_type: String(formData.vehicle_type || 'Truck').trim(),
    make: String(formData.make || '').trim() || null,
    model: String(formData.model || '').trim() || null,
    year: String(formData.year || '').trim() || null,
    chassis_number: String(formData.chassis_number || '').trim().toUpperCase() || null,
    engine_number: String(formData.engine_number || '').trim().toUpperCase() || null,
    allocated_operation: String(formData.allocated_operation || '').trim() || null,
    insurance_expiry_date: cleanDateOrNull(formData.insurance_expiry_date),
    revenue_licence_expiry_date: cleanDateOrNull(formData.revenue_licence_expiry_date),
    driver: String(formData.driver || '').trim() || null,
    owner: String(formData.owner || '').trim() || null,
    serial_number: String(formData.serial_number || '').trim() || null,
  };
}

export default function VehicleRegistrySection({
  vehicles,
  setVehicles,
  canManage = true,
  canDelete = true,
  styles = {},
}) {
  const [form, setForm] = useState(EMPTY_VEHICLE_FORM);
  const [editingId, setEditingId] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const [filterField, setFilterField] = useState('all');
  const [filterValue, setFilterValue] = useState('');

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
        setVehicles((prev) => prev.map((v) => (v.id === editingId ? updated : v)));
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
    if (!query) return vehicles;

    return vehicles.filter((vehicle) => {
      if (filterField === 'all') {
        return VEHICLE_FIELDS.some(({ key }) =>
          String(vehicle[key] ?? '').toLowerCase().includes(query)
        );
      }
      return String(vehicle[filterField] ?? '').toLowerCase().includes(query);
    });
  }, [vehicles, filterField, filterValue]);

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

      <div style={styles.card}>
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

          {filterValue && (
            <button
              type="button"
              style={styles.secondaryBtn}
              onClick={() => setFilterValue('')}
            >
              Clear Filter
            </button>
          )}
        </div>

        <p>
          Showing <strong>{filteredVehicles.length}</strong> of{' '}
          <strong>{vehicles.length}</strong> vehicles
        </p>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {VEHICLE_FIELDS.map((field) => (
                  <th
                    key={field.key}
                    style={{ textAlign: 'left', padding: '8px', borderBottom: '1px solid #ddd' }}
                  >
                    {field.label}
                  </th>
                ))}
                {(canManage || canDelete) && (
                  <th
                    style={{ textAlign: 'left', padding: '8px', borderBottom: '1px solid #ddd' }}
                  >
                    Actions
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {filteredVehicles.length === 0 ? (
                <tr>
                  <td
                    colSpan={VEHICLE_FIELDS.length + (canManage || canDelete ? 1 : 0)}
                    style={{ padding: '12px', textAlign: 'center' }}
                  >
                    No matching vehicles found.
                  </td>
                </tr>
              ) : (
                filteredVehicles.map((vehicle) => (
                  <tr key={vehicle.id}>
                    {VEHICLE_FIELDS.map((field) => (
                      <td
                        key={field.key}
                        style={{ padding: '8px', borderBottom: '1px solid #eee' }}
                      >
                        {vehicle[field.key] || '-'}
                      </td>
                    ))}
                    {(canManage || canDelete) && (
                      <td style={{ padding: '8px', borderBottom: '1px solid #eee' }}>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          {canManage && (
                            <button
                              type="button"
                              style={styles.secondaryBtn}
                              onClick={() => handleEdit(vehicle)}
                            >
                              Edit
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              style={styles.secondaryBtn}
                              onClick={() => handleDelete(vehicle.id)}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
