/**
 * Versiones vigentes de documentos legales y normas de comunidad de LOOP.
 * Incrementar el numero de version cuando se modifiquen condiciones sustanciales
 * para poder identificar usuarios que requieran una nueva aceptacion.
 */
export const CURRENT_LEGAL_VERSIONS = {
    terms: '1.1.0',
    privacy: '1.1.0',
    guidelines: '1.1.0'
}

export function buildLegalAcceptanceRecord(date = new Date()) {
    return {
        terms_version: CURRENT_LEGAL_VERSIONS.terms,
        privacy_version: CURRENT_LEGAL_VERSIONS.privacy,
        guidelines_version: CURRENT_LEGAL_VERSIONS.guidelines,
        accepted_at: date
    }
}

export function hasAcceptedCurrentLegal(user) {
    const acc = user?.legal_acceptance
    if (!acc || !acc.accepted_at) return false
    return (
        acc.terms_version === CURRENT_LEGAL_VERSIONS.terms &&
        acc.privacy_version === CURRENT_LEGAL_VERSIONS.privacy &&
        acc.guidelines_version === CURRENT_LEGAL_VERSIONS.guidelines
    )
}
