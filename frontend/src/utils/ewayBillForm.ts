/** Which e-way bill fields apply, and the payload the modal sends (#1220). */

export const ROAD_MODE = '1';
export const SUB_SUPPLY_EXPORT = '3';

type ShownFields = {
  transaction_type: string;
  sub_supply_type: string;
  transport_mode: string;
};

type PayloadFields = ShownFields & {
  seller_state_code: string;
  dispatch_state_code: string;
  buyer_state_code: string;
  ship_to_state_code: string;
  transport_doc_no: string;
  transport_doc_date: string;
};

// NIC only separates the actual from-state on a Dispatch From movement, and the
// actual to-state on a Ship To movement or an export.
export function showDispatchState(form: ShownFields): boolean {
  return form.transaction_type === '3' || form.transaction_type === '4';
}

export function showShipToState(form: ShownFields): boolean {
  return form.transaction_type === '2' || form.transaction_type === '4' || form.sub_supply_type === SUB_SUPPLY_EXPORT;
}

/** Rail, air and ship carry a transport document; by road the fields are hidden. */
export function showTransportDoc(form: ShownFields): boolean {
  return form.transport_mode !== ROAD_MODE;
}

/**
 * The form as sent to the server: a field the modal hides for this form isn't sent
 * with what was typed before it was hidden. A transport document typed under Rail and
 * left behind on a switch to Road would otherwise be checked on a field the user can't
 * see, and end up in the Road e-way bill's JSON.
 */
export function ewayBillPayload<T extends PayloadFields>(form: T): T {
  const transportDoc = showTransportDoc(form);
  return {
    ...form,
    dispatch_state_code: showDispatchState(form) ? form.dispatch_state_code : form.seller_state_code,
    ship_to_state_code: showShipToState(form) ? form.ship_to_state_code : form.buyer_state_code,
    transport_doc_no: transportDoc ? form.transport_doc_no : '',
    transport_doc_date: transportDoc ? form.transport_doc_date : '',
  };
}
