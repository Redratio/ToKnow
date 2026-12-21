// Claims may cite only primary documents or progress. A link can use a claim,
// but cannot use another link. This keeps validation bounded to two levels.
export const currentEvidence=`EXISTS(
  SELECT 1 FROM claim_evidence support
  WHERE support.claim_id=c.object_id AND support.claim_version=c.version AND support.stance='supports'
) AND NOT EXISTS(
  SELECT 1 FROM claim_evidence ev LEFT JOIN objects src ON src.id=ev.source_id
  WHERE ev.claim_id=c.object_id AND ev.claim_version=c.version
    AND (src.id IS NULL OR src.version<>ev.source_version)
)`

const now="CAST(round(unixepoch('now','subsec')*1000) AS INTEGER)"
const usableClaim=`c.current=1 AND c.state='accepted'
  AND (c.valid_from IS NULL OR c.valid_from<=${now})
  AND (c.valid_until IS NULL OR c.valid_until>${now})
  AND ${currentEvidence}`

export const currentProof=`p.version=l.proof_version AND (p.kind<>'claim' OR EXISTS(
  SELECT 1 FROM claims c WHERE c.object_id=p.id AND c.version=p.version AND ${usableClaim}
))`

export function claimUsable(sql,proof) {
  return !!sql(`SELECT 1 FROM claims c WHERE c.object_id=? AND c.version=? AND ${usableClaim}`)
    .get(proof.id,proof.version)
}
