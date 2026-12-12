CREATE OR REPLACE FUNCTION "fn_guard_answer_vote"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_post_type text;
  v_status text;
  v_author_id uuid;
BEGIN
  SELECT post_type, status, author_id
    INTO v_post_type, v_status, v_author_id
    FROM "post"
   WHERE id = NEW.post_id;

  IF NOT FOUND OR v_post_type <> 'answer' OR v_status <> 'published' THEN
    RAISE EXCEPTION 'Votes are only allowed on published answers.'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_answer_vote_target_answer';
  END IF;

  IF v_author_id = NEW.user_id THEN
    RAISE EXCEPTION 'You cannot vote on your own answer.'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_answer_vote_no_self_vote';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_answer_vote_guard" ON "answer_vote";
--> statement-breakpoint
CREATE TRIGGER "trg_answer_vote_guard"
BEFORE INSERT OR UPDATE ON "answer_vote"
FOR EACH ROW
EXECUTE FUNCTION "fn_guard_answer_vote"();
