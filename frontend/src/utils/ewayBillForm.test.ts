import { describe, expect, it } from 'vitest';
import { ROAD_MODE, ewayBillPayload, showTransportDoc } from './ewayBillForm';

const base = {
  transaction_type: '1',
  sub_supply_type: '1',
  transport_mode: ROAD_MODE,
  seller_state_code: '27',
  dispatch_state_code: '',
  buyer_state_code: '29',
  ship_to_state_code: '',
  transport_doc_no: '',
  transport_doc_date: '',
  vehicle_number: 'MH12AB1234',
};

describe('ewayBillPayload (#1220)', () => {
  it('drops a transport document typed under Rail after a switch to Road', () => {
    const form = { ...base, transport_mode: ROAD_MODE, transport_doc_no: 'RR 12/34#', transport_doc_date: '2026-11-30' };
    const payload = ewayBillPayload(form);
    expect(payload.transport_doc_no).toBe('');
    expect(payload.transport_doc_date).toBe('');
    expect(payload.vehicle_number).toBe('MH12AB1234');
    // The form itself keeps the value, so switching back to Rail shows it again.
    expect(form.transport_doc_no).toBe('RR 12/34#');
  });

  it.each(['2', '3', '4'])('sends the transport document for mode %s', (mode) => {
    const payload = ewayBillPayload({ ...base, transport_mode: mode, transport_doc_no: 'RR1234', transport_doc_date: '2026-11-30' });
    expect(payload.transport_doc_no).toBe('RR1234');
    expect(payload.transport_doc_date).toBe('2026-11-30');
  });

  it('still sends the seller and buyer states when the actual-state fields are hidden', () => {
    const payload = ewayBillPayload({ ...base, dispatch_state_code: '07', ship_to_state_code: '09' });
    expect(payload.dispatch_state_code).toBe('27');
    expect(payload.ship_to_state_code).toBe('29');
  });

  it('shows the transport document fields for every mode but Road', () => {
    expect(showTransportDoc({ ...base, transport_mode: ROAD_MODE })).toBe(false);
    expect(showTransportDoc({ ...base, transport_mode: '2' })).toBe(true);
  });
});
