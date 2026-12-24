/* =============================================================
   store.js — Persistencia
   -------------------------------------------------------------
   Todo vive en localStorage, en el teléfono de cada persona.
   No hay servidor: nadie más puede ver estos datos.
   ============================================================= */

import { CONTRATO_DEFAULT } from './calc.js?v=15';

const K_CONTRATO = 'shaot.contrato';
const K_JORNADAS = 'shaot.jornadas';
const K_RECIBOS  = 'shaot.recibos';
const K_FESTIVOS = 'shaot.festivos';

function leer(clave, porDefecto) {
  try {
    const txt = localStorage.getItem(clave);
    return txt ? JSON.parse(txt) : porDefecto;
  } catch (e) {
    console.warn('No se pudo leer', clave, e);
    return porDefecto;
  }
}

function escribir(clave, valor) {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
    return true;
  } catch (e) {
    console.warn('No se pudo guardar', clave, e);
    return false;
  }
}

/* ---------- contrato ---------- */

export function cargarContrato() {
  const guardado = leer(K_CONTRATO, null);
  if (!guardado) return structuredClone(CONTRATO_DEFAULT);

  // Mezcla con el default para que las versiones nuevas no rompan datos viejos
  const c = {
    ...structuredClone(CONTRATO_DEFAULT),
    ...guardado,
    tramos: { ...structuredClone(CONTRATO_DEFAULT.tramos), ...(guardado.tramos || {}) }
  };

  // Antes la noche se decidía por la hora de entrada y los campos significaban
  // otra cosa. Si el contrato guardado es de esa época, se reponen los valores
  // nuevos para no arrastrar una franja incorrecta.
  let migrado = false;

  if ((guardado.esquemaNoche || 1) < 2) {
    c.nocheDesde    = CONTRATO_DEFAULT.nocheDesde;
    c.nocheHasta    = CONTRATO_DEFAULT.nocheHasta;
    c.nocheMinHoras = CONTRATO_DEFAULT.nocheMinHoras;
    c.esquemaNoche  = 2;
    migrado = true;
  }

  // Antes había una sola lista de "días especiales" para viernes y sábado.
  // Ahora cada día de la semana apunta a su propia tabla de tramos, así
  // que se traduce la lista vieja y se conserva lo que el usuario tenía.
  if (!guardado.tablaPorDia) {
    const viejos = guardado.diasEspeciales || [5, 6];
    c.tablaPorDia = [0,1,2,3,4,5,6].map(d => {
      if (!viejos.includes(d)) return 'regular';
      return d === 5 ? 'viernes' : 'especial';
    });
    c.esquemaTablas = 1;
    migrado = true;
  }

  // La tabla del viernes arranca igual que la del sábado, para que la
  // migración no cambie ningún número sin que el usuario lo pida.
  if (!c.tramos.viernes) {
    c.tramos.viernes = structuredClone(c.tramos.especial || CONTRATO_DEFAULT.tramos.especial);
    migrado = true;
  }

  // Ajuste al תלוש real: pausa sólo en días comunes/noche y norma diaria
  // de 8.5 h dom–mié y 8 h el jueves. Los contratos viejos no tenían estos
  // campos; el default ya los trae al mezclar, acá sólo se deja registrado.
  if ((guardado.esquemaRecibo || 0) < 1) {
    c.pausaTipos  = guardado.pausaTipos  || structuredClone(CONTRATO_DEFAULT.pausaTipos);
    c.normaPorDia = guardado.normaPorDia || structuredClone(CONTRATO_DEFAULT.normaPorDia);
    c.esquemaRecibo = 1;
    migrado = true;
  }

  // v15: דמי הבראה. Los campos nuevos llegan con el default al mezclar.
  if ((guardado.esquemaHavraa || 0) < 1) {
    c.esquemaHavraa = 1;
    migrado = true;
  }

  delete c.diasEspeciales;
  delete c.diasViernes;

  if (migrado) escribir(K_CONTRATO, c);

  // Antes había una lista de "días especiales" y una sola tabla para todos.
  // Ahora cada día apunta a la tabla que quiera, así el viernes se puede
  // configurar aparte del sábado.
  if ((guardado.esquemaTablas || 0) < 1) {
    const viejos = guardado.diasEspeciales || [5, 6];
    c.tablaPorDia = [0,1,2,3,4,5,6].map(d =>
      !viejos.includes(d) ? 'regular' : (d === 5 ? 'viernes' : 'especial'));
    c.esquemaTablas = 1;
    escribir(K_CONTRATO, c);
  }

  return c;
}

export function guardarContrato(c) { return escribir(K_CONTRATO, c); }

/* ---------- jornadas ---------- */

export function cargarJornadas() { return leer(K_JORNADAS, []); }

export function guardarJornadas(js) { return escribir(K_JORNADAS, js); }

export function jornadasDelMes(todas, mes) {
  return todas.filter(j => j.fecha.startsWith(mes))
              .sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/** Devuelve también las del mes anterior: hacen falta para detectar el 7.º día. */
export function jornadasConContexto(todas, mes) {
  const [a, m] = mes.split('-').map(Number);
  const prev = new Date(a, m - 2, 1);
  const mesPrev = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
  return todas.filter(j => j.fecha.startsWith(mes) || j.fecha.startsWith(mesPrev));
}

/* ---------- recibos (lo cobrado según el תלוש) ---------- */

export function cargarRecibos() { return leer(K_RECIBOS, {}); }

export function guardarRecibo(mes, bruto) {
  const r = cargarRecibos();
  if (bruto === null || bruto === '') delete r[mes];
  else r[mes] = Number(bruto);
  return escribir(K_RECIBOS, r);
}

/* ---------- festivos (Hebcal) ---------- */

export function festivosGuardados() { return leer(K_FESTIVOS, {}); }

/**
 * Trae los festivos judíos del año desde Hebcal y los cachea.
 * Si no hay conexión, usa lo que ya esté guardado.
 * Sólo marcamos los días en que efectivamente no se trabaja (yomtov).
 */
export async function asegurarFestivos(anio) {
  const cache = festivosGuardados();
  if (cache[anio]) return cache;

  const url = `https://www.hebcal.com/hebcal?v=1&cfg=json&maj=on&min=off&mod=off`
            + `&nx=off&ss=off&mf=off&c=off&year=${anio}&month=x&geo=none`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Hebcal ' + res.status);
    const data = await res.json();
    const dias = {};
    for (const item of (data.items || [])) {
      if (item.yomtov && item.date) {
        dias[item.date.slice(0, 10)] = item.title;
      }
    }
    cache[anio] = dias;
    escribir(K_FESTIVOS, cache);
  } catch (e) {
    console.warn('Festivos no disponibles sin conexión:', e.message);
    cache[anio] = cache[anio] || {};
  }
  return cache;
}

export function setFestivos(cache) {
  const s = new Set();
  for (const anio of Object.keys(cache)) {
    for (const f of Object.keys(cache[anio] || {})) s.add(f);
  }
  return s;
}

/* ---------- respaldo ---------- */

export function exportarTodo() {
  return JSON.stringify({
    version: 1,
    exportado: new Date().toISOString(),
    contrato: cargarContrato(),
    jornadas: cargarJornadas(),
    recibos: cargarRecibos()
  }, null, 2);
}

export function importarTodo(texto) {
  const data = JSON.parse(texto);
  if (!data.jornadas) throw new Error('El archivo no tiene jornadas.');
  if (data.contrato) escribir(K_CONTRATO, data.contrato);
  escribir(K_JORNADAS, data.jornadas);
  if (data.recibos) escribir(K_RECIBOS, data.recibos);
  return data.jornadas.length;
}
