/**
 * T-023.2 - Validacion deterministica de que cada endpoint referencia una
 * entidad que realmente existe en el modelo de datos aprobado.
 *
 * Dos funciones a proposito, siguiendo el patron de testing/coverage.js:
 *
 * - `findEndpointMismatches` ENCUENTRA los problemas y los devuelve. La usan
 *   generar, ajustar y editar, que guardan el borrador igual y adjuntan los
 *   hallazgos para que se vean en pantalla.
 * - `assertEndpointsCoherentOrThrow` TIRA. La usa solo aprobar.
 *
 * Por que se separo: antes se validaba ANTES de persistir y se tiraba, asi
 * que un solo endpoint mal referenciado descartaba la generacion completa.
 * El usuario pedia un ajuste, veia un 502 y se quedaba con el borrador
 * anterior intacto - o sin ninguno - sin forma de saber que habia cambiado
 * ni como arreglarlo salvo regenerar todo y pagar otra llamada a la IA.
 *
 * La invariante que importa sigue intacta: lo que consumen las etapas
 * siguientes son las versiones APROBADAS, y aprobar si valida.
 */
const { EndpointEntityMismatchError } = require('./api-spec.errors');

/**
 * @returns {Array<{method: string, path: string, resourceEntity: string}>}
 *   endpoints que apuntan a una entidad inexistente. Vacio = todo coherente.
 */
function findEndpointMismatches(endpoints, entities) {
  const entityNames = new Set((entities || []).map((entity) => entity.name));
  return (endpoints || [])
    .filter((endpoint) => !entityNames.has(endpoint.resourceEntity))
    .map((endpoint) => ({
      method: endpoint.method,
      path: endpoint.path,
      resourceEntity: endpoint.resourceEntity,
    }));
}

function describeMismatches(mismatches) {
  return mismatches.map((e) => `${e.method} ${e.path} -> ${e.resourceEntity}`).join(', ');
}

function assertEndpointsCoherentOrThrow(endpoints, entities) {
  const mismatches = findEndpointMismatches(endpoints, entities);
  if (mismatches.length > 0) {
    throw new EndpointEntityMismatchError(
      `Los siguientes endpoints referencian entidades que no existen en el modelo de datos aprobado: ${describeMismatches(mismatches)}`
    );
  }
}

/**
 * Compatibilidad: el nombre anterior, que tiraba. Se mantiene para no
 * romper a quien lo importe, apuntando a la version que tira.
 */
const validateEndpointsAgainstDataModel = assertEndpointsCoherentOrThrow;

module.exports = {
  findEndpointMismatches,
  describeMismatches,
  assertEndpointsCoherentOrThrow,
  validateEndpointsAgainstDataModel,
};
