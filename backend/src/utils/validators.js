// Validación de documentos fiscales españoles (NIF, NIE y CIF) con dígito de control
const NIF_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';

function validDni(v) {
  const m = /^(\d{8})([A-Z])$/.exec(v);
  return Boolean(m) && NIF_LETTERS[Number(m[1]) % 23] === m[2];
}

function validNie(v) {
  const m = /^([XYZ])(\d{7})([A-Z])$/.exec(v);
  if (!m) return false;
  const num = Number('XYZ'.indexOf(m[1]) + m[2]);
  return NIF_LETTERS[num % 23] === m[3];
}

function validCif(v) {
  const m = /^([ABCDEFGHJNPQRSUVW])(\d{7})([0-9A-J])$/.exec(v);
  if (!m) return false;
  const [, org, digits, ctrl] = m;

  let sum = 0;
  for (let i = 0; i < 7; i++) {
    const d = Number(digits[i]);
    if (i % 2 === 0) {
      const x = d * 2;
      sum += Math.floor(x / 10) + (x % 10);
    } else {
      sum += d;
    }
  }
  const control = (10 - (sum % 10)) % 10;
  const letter = 'JABCDEFGHI'[control];

  if ('PQRSNW'.includes(org)) return ctrl === letter; // control siempre letra
  if ('ABEH'.includes(org)) return ctrl === String(control); // control siempre número
  return ctrl === String(control) || ctrl === letter;
}

// Recibe el valor ya en mayúsculas y sin espacios ni guiones
const validNifCif = (v) => validDni(v) || validNie(v) || validCif(v);

// Caracteres de control (nulo, saltos de línea, tabuladores...) y los que cambian la dirección del
// texto (U+202E y similares, sirven para disfrazar un nombre en pantalla). Ningún campo de una sola
// línea los necesita; el nulo, además, hace fallar a PostgreSQL con un error 500.
const UNSAFE_TEXT = /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;
const safeText = (v) => !UNSAFE_TEXT.test(v);
const UNSAFE_TEXT_MESSAGE = 'contiene caracteres no permitidos';

module.exports = { validNifCif, safeText, UNSAFE_TEXT_MESSAGE };
