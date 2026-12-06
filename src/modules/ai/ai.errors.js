class AiTimeoutError extends Error {
  constructor(message = 'Tiempo de espera agotado al llamar al proveedor de IA', options = {}) {
    super(message, options);
    this.name = 'AiTimeoutError';
  }
}

class AiProviderError extends Error {
  constructor(message = 'El proveedor de IA no pudo procesar la solicitud', options = {}) {
    super(message, options);
    this.name = 'AiProviderError';
    this.retryable = Boolean(options.retryable);
  }
}

/**
 * `options.issues` son los problemas de zod, en forma reducida
 * (`{ path, code, message }`), para que el log diga QUE campo de la
 * respuesta incumplio el contrato.
 *
 * Sin esto el log decia solo "La respuesta de la IA no cumple el contrato
 * esperado para esta tarea", que en una respuesta de 14 pantallas con
 * maquetado no alcanza para saber donde mirar: hubo que reproducir la falla
 * a mano para averiguarlo. Se guarda la RUTA del campo y el mensaje, nunca
 * la respuesta entera.
 */
class AiResponseValidationError extends Error {
  constructor(message = 'La respuesta del proveedor de IA no es valida', options = {}) {
    super(message, options);
    this.name = 'AiResponseValidationError';
    this.issues = options.issues;
  }
}

module.exports = { AiTimeoutError, AiProviderError, AiResponseValidationError };
