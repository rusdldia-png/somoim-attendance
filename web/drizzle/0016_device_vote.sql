ALTER TABLE gym_vote_entries_v2 ADD COLUMN voter_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS gym_vote_entries_device_vote
ON gym_vote_entries_v2(vote_id, voter_id)
WHERE voter_id IS NOT NULL;
