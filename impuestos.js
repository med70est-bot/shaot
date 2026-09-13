/* =============================================================
   impuestos.js — Descuentos de ley (Israel)
   -------------------------------------------------------------
   Valores de 2026, verificados contra recibos reales.
   Funciones puras: entra un bruto, sale el detalle de descuentos.

   Importante: el impuesto a las ganancias en Israel se liquida de
   forma ACUMULADA sobre el año. Acá se calcula mes por mes de forma
   aislada, así que el número puede diferir del recibo aunque el
   total del año cierre. La interfaz lo aclara.
   ============================================================= */

export const TASAS = {
  anio: 2026,

  /* Tramos mensuales de מס הכנסה. Se ensancharon en enero de 2026
     (tikún 288): el 20 % llega hasta 19.000 y el 31 % hasta 25.100. */
  tramosImpuesto: [
    { hasta:  7010, pct: 10 },
    { hasta: 10060, pct: 14 },
    { hasta: 19000, pct: 20 },
    { hasta: 25100, pct: 31 },
    { hasta: 46690, pct: 35 },
    { hasta: 60130, pct: 47 },
    { hasta:  null, pct: 50 }   // incluye el 3 % de מס יסף
  ],

  /* נקודת זיכוי: cada punto descuenta este monto del impuesto. */
  puntoCredito: 242,

  /* ביטוח לאומי y ביטוח בריאות: dos tramos, con tope mensual. */
  umbralReducido: 7703,     // 60 % del salario promedio
  techo: 51910,             // por encima no se aporta
  leumiReducida: 1.04,
  leumiPlena: 7.00,
  saludReducida: 3.23,
  saludPlena: 5.17,

  /* Crédito por aportes a pensión: se descuenta del impuesto. */
  creditoPensionPct: 35
};

/* =============================================================
   Regímenes de aportes
   -------------------------------------------------------------
   El impuesto a las ganancias es el mismo para los dos: mismos
   tramos, mismos puntos de crédito, mismo método acumulado.
   Lo que cambia son los aportes a la seguridad social.

   Verificado contra recibos reales de 2026.
   ============================================================= */

export const REGIMENES = {
  /* Residente israelí. */
  israeli: {
    id: 'israeli',
    aportes: [
      { id: 'leumi', bajo: 1.04, alto: 7.00 },
      { id: 'salud', bajo: 3.23, alto: 5.17 }
    ],
    fijos: [],
    creditoPension: 35,
    basePensionPorDefecto: 'salario'
  },

  /* Trabajador de la Autoridad Palestina (עובדי רש"פ).
     Solo cotiza accidente de trabajo, maternidad e insolvencia del
     empleador, por eso el aporte propio es mínimo. El היטל השוואה
     cubre la diferencia hasta igualar lo que aporta un israelí:
     0.07 + 0.97 = 1.04 y 0.61 + 6.39 = 7.00, los mismos números.
     La salud no va por el sistema israelí sino por un sello fijo. */
  rashap: {
    id: 'rashap',
    aportes: [
      { id: 'leumi',  bajo: 0.07, alto: 0.61 },
      { id: 'heitel', bajo: 0.97, alto: 6.39 }
    ],
    fijos: [
      { id: 'bulBriut', monto: 93, minDias: 7, minHoras: 4 }
    ],
    creditoPension: 0,          // los aportes a בארקה no dan crédito
    basePensionPorDefecto: 'regulares'
  }
};

/** Reparte un monto entre los tramos y devuelve el impuesto bruto. */
export function impuestoPorTramos(imponible, tramos = TASAS.tramosImpuesto) {
  let total = 0, desde = 0;
  const detalle = [];
  for (const t of tramos) {
    const tope = t.hasta == null ? Infinity : t.hasta;
    const enTramo = Math.min(imponible, tope) - desde;
    if (enTramo > 0) {
      const monto = enTramo * t.pct / 100;
      detalle.push({ desde, hasta: t.hasta, pct: t.pct, base: enTramo, monto });
      total += monto;
    }
    desde = tope;
    if (imponible <= tope) break;
  }
  return { total, detalle };
}

/** מס הכנסה: tramos, menos puntos de crédito, menos crédito por pensión. */
export function impuestoRenta(imponible, puntos, aportePension, tasas = TASAS, pctCredito) {
  const { total: bruto, detalle } = impuestoPorTramos(imponible, tasas.tramosImpuesto);
  const creditoPuntos  = (puntos || 0) * tasas.puntoCredito;
  const pct = pctCredito ?? tasas.creditoPensionPct;
  const creditoPension = (aportePension || 0) * pct / 100;
  const neto = Math.max(0, bruto - creditoPuntos - creditoPension);
  return { bruto, creditoPuntos, creditoPension, neto, detalle };
}

/** Aporte en dos tramos con piso y techo. */
export function dosTramos(base, bajo, alto, tasas = TASAS) {
  const tope = Math.min(base, tasas.techo);
  const parteBaja = Math.min(tope, tasas.umbralReducido);
  const parteAlta = Math.max(0, tope - tasas.umbralReducido);
  return parteBaja * bajo / 100 + parteAlta * alto / 100;
}

export function bituajLeumi(base, tasas = TASAS) {
  return dosTramos(base, tasas.leumiReducida, tasas.leumiPlena, tasas);
}

export function seguroSalud(base, tasas = TASAS) {
  return dosTramos(base, tasas.saludReducida, tasas.saludPlena, tasas);
}

/** El régimen del contrato, con el israelí como opción por defecto. */
export function regimenDe(contrato) {
  return REGIMENES[contrato?.regimen] || REGIMENES.israeli;
}

/**
 * Sobre qué monto se calcula el aporte a pensión.
 *  'salario'   → el sueldo base fijo (מבטחים en contrato mensual)
 *  'regulares' → solo las horas al 100 % (בארקה: las extras no cuentan
 *                porque no entran en la base de פיצויי פיטורים)
 *  'bruto'     → todo
 */
export function basePension(bruto, contrato, extra = {}) {
  const modo = contrato.pensionBase || regimenDe(contrato).basePensionPorDefecto;
  if (modo === 'salario' && contrato.modo === 'mensual') return contrato.salarioMensual;
  if (modo === 'regulares') return extra.montoRegulares ?? bruto;
  return bruto;
}

/**
 * Descuentos completos de un mes.
 *
 * @param bruto     bruto del mes que calculó la app
 * @param contrato  régimen, puntos de crédito, y % y base de pensión
 * @param extra     { montoRegulares, diasTrabajados, horasTotal }
 */
export function calcularNeto(bruto, contrato, extra = {}) {
  const reg = regimenDe(contrato);
  const tasas = extra.tasas || TASAS;

  const base = basePension(bruto, contrato, extra);
  const pension = base * (contrato.pensionPct || 0) / 100;

  // Aportes proporcionales del régimen
  const aportes = reg.aportes.map(a => ({
    id: a.id,
    monto: dosTramos(bruto, a.bajo, a.alto, tasas)
  }));

  // Montos fijos, como el bול בריאות de ₪93
  const fijos = reg.fijos
    .filter(f => {
      if (f.minDias == null) return true;
      // Sin datos de asistencia se asume que corresponde.
      const d = extra.diasTrabajados;
      return d == null || d > f.minDias;
    })
    .map(f => ({ id: f.id, monto: f.monto }));

  const creditoPensionPct = reg.creditoPension ?? 0;
  const renta = impuestoRenta(bruto, contrato.puntosCredito,
                              creditoPensionPct > 0 ? pension : 0, tasas,
                              creditoPensionPct);

  const otros = contrato.otrosDescuentos || 0;
  const sumaAportes = aportes.reduce((s, a) => s + a.monto, 0);
  const sumaFijos = fijos.reduce((s, f) => s + f.monto, 0);
  const descuentos = renta.neto + sumaAportes + sumaFijos + pension + otros;

  // Compatibilidad con la interfaz: se exponen también por nombre.
  const porId = Object.fromEntries([...aportes, ...fijos].map(a => [a.id, a.monto]));

  return {
    bruto,
    regimen: reg.id,
    impuesto: renta.neto,
    impuestoBruto: renta.bruto,
    creditoPuntos: renta.creditoPuntos,
    creditoPension: renta.creditoPension,
    tramosImpuesto: renta.detalle,
    aportes,
    fijos,
    leumi: porId.leumi || 0,
    salud: porId.salud || 0,
    heitel: porId.heitel || 0,
    bulBriut: porId.bulBriut || 0,
    pension,
    basePension: base,
    otros,
    descuentos,
    neto: bruto - descuentos,
    marginal: marginalDe(bruto, tasas)
  };
}

/** Tasa marginal: cuánto se lleva el impuesto del próximo shekel. */
export function marginalDe(imponible, tasas = TASAS) {
  let desde = 0;
  for (const t of tasas.tramosImpuesto) {
    const tope = t.hasta == null ? Infinity : t.hasta;
    if (imponible <= tope) return t.pct;
    desde = tope;
  }
  return tasas.tramosImpuesto[tasas.tramosImpuesto.length - 1].pct;
}
