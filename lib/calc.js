/* Shared money maths. Used by the server (authoritative) and the browser (preview).
   All arithmetic is done in integer paise so totals never drift. */
(function (root) {
  const toP = (r) => Math.round(Number(r || 0) * 100);
  const toR = (p) => p / 100;

  function calcTotals(items, opts) {
    opts = opts || {};
    const subP = (items || []).reduce((a, it) => a + toP(it.price) * (Number(it.qty) || 0), 0);
    let discP = 0;
    const dv = Math.max(0, Number(opts.discountValue) || 0);
    if (opts.discountType === 'percent') discP = Math.round(subP * Math.min(dv, 100) / 100);
    else discP = toP(dv);
    discP = Math.min(Math.max(discP, 0), subP);
    const netP = subP - discP;
    const scP = Math.round(netP * Math.max(0, Number(opts.serviceChargePct) || 0) / 100);
    const taxPct = Math.max(0, Number(opts.taxPct) || 0);
    const taxP = Math.round((netP + scP) * taxPct / 100);
    const cgstP = Math.floor(taxP / 2), sgstP = taxP - cgstP;
    const rawP = netP + scP + taxP;
    const totalP = opts.roundOff === false ? rawP : Math.round(rawP / 100) * 100;
    return {
      subtotal: toR(subP), discount: toR(discP), serviceCharge: toR(scP),
      taxPct, tax: toR(taxP), cgst: toR(cgstP), sgst: toR(sgstP),
      roundOff: toR(totalP - rawP), total: toR(totalP)
    };
  }
  const api = { calcTotals, toP, toR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MishCalc = api;
})(typeof self !== 'undefined' ? self : this);
