CREATE TABLE review_decision (
    decision_id TEXT PRIMARY KEY,
    db_id TEXT NOT NULL REFERENCES database_info(db_id) ON DELETE CASCADE,
    subject_type TEXT NOT NULL CHECK (subject_type IN ('person', 'parent_edge')),
    person_id TEXT NOT NULL REFERENCES person(person_id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES person(person_id) ON DELETE CASCADE,
    decision TEXT NOT NULL CHECK (decision IN ('confirmed', 'rejected', 'needs_research')),
    note TEXT,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((subject_type = 'parent_edge') = (parent_id IS NOT NULL))
);

CREATE UNIQUE INDEX review_decision_subject
    ON review_decision (db_id, subject_type, person_id, COALESCE(parent_id, ''));

CREATE INDEX review_decision_person ON review_decision (person_id);
CREATE INDEX review_decision_parent ON review_decision (parent_id) WHERE parent_id IS NOT NULL;
