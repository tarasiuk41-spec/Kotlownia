(() => {
  const day = 86400000;
  const time = entry => new Date(entry?.date ?? '').getTime();
  function group(feeds = [], now = Date.now()) {
    const rows = [...feeds].filter(f => Number.isFinite(time(f)) && time(f) <= now + 60000 && Number(f.bags) > 0)
      .sort((a,b) => time(a)-time(b) || Number(a.kind==='topup')-Number(b.kind==='topup') || Number(a.id)-Number(b.id));
    const cycles = [];
    for (const row of rows) {
      if (row.kind === 'topup') {
        const c = cycles.at(-1);
        if (c) {
          c.topups.push(row);
          c.bags += Number(row.bags);
        }
      } else {
        cycles.push({...row, initialBags:Number(row.bags), bags:Number(row.bags), topups:[]});
      }
    }
    return {rows, cycles};
  }
  function estimate(cycle, bagKg, rate, at = Date.now()) {
    let prev = time(cycle);
    if (!cycle || !Number.isFinite(prev) || prev > at + 60000 || !Number.isFinite(bagKg) || bagKg <= 0 ||
        !Number.isFinite(cycle.initialBags) || cycle.initialBags <= 0) return null;
    const validRate = Number.isFinite(rate) && rate > 0;
    let last = cycle, kg = cycle.initialBags * bagKg;
    const burn = (kg, elapsed) => Math.max(0, kg - elapsed / day * (validRate ? rate : 0));
    for (const entry of cycle.topups || []) {
      const t = time(entry);
      if (t <= at && t >= prev) {
        kg = burn(kg,t-prev) + Number(entry.bags)*bagKg;
        last = entry;
        prev = t;
      }
    }
    if (!validRate && at - time(cycle) >= 60000) return null;
    return {kg:burn(kg,Math.max(0,at-prev)), days:validRate ? burn(kg,Math.max(0,at-prev))/rate : null,
      anchorKg:kg, anchorAt:prev, anchorId:last.id};
  }
  globalThis.KotlowniaLedger = Object.freeze({group,estimate});
})();
