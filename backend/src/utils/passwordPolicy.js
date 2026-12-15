// Política de contraseñas nuevas (registro y cambio de contraseña).
// Usa zxcvbn (@zxcvbn-ts), que estima lo fácil que es adivinar una contraseña: listas de
// contraseñas comunes, palabras en español, patrones de teclado (qwerty), años, repeticiones
// y los datos del propio usuario (nombre, usuario, email).
const { ZxcvbnFactory } = require('@zxcvbn-ts/core');
const common = require('@zxcvbn-ts/language-common');
const es = require('@zxcvbn-ts/language-es-es');

const zxcvbn = new ZxcvbnFactory({
  translations: es.translations,
  graphs: common.adjacencyGraphs,
  dictionary: { ...common.dictionary, ...es.dictionary },
});

const MIN_LENGTH = 8;
const MAX_BYTES = 72; // bcrypt ignora lo que pasa de 72 bytes (una tilde o una ñ ocupan 2, un emoji 4)
const MIN_SCORE = 2;  // de 0 (trivial) a 4 (muy difícil de adivinar)

// Devuelve null si la contraseña es válida, o el motivo (en español) si no lo es
function passwordProblem(password, userInputs = []) {
  if (typeof password !== 'string' || password.length < MIN_LENGTH) {
    return `La contraseña debe tener al menos ${MIN_LENGTH} caracteres`;
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_BYTES) {
    return 'La contraseña es demasiado larga: acórtala o usa menos tildes, ñ y símbolos';
  }

  const inputs = userInputs.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim().toLowerCase());
  const result = zxcvbn.check(password, inputs);
  if (result.score >= MIN_SCORE) return null;

  const warning = result.feedback.warning ? ` ${result.feedback.warning}` : '';
  // Sin un ejemplo concreto: quien lo copiara tendría una contraseña conocida (está en el código)
  return `Esa contraseña es demasiado fácil de adivinar.${warning} Prueba con una frase de 3 o 4 palabras que no tengan relación entre sí.`;
}

module.exports = { passwordProblem };
