-- Only the conversation ID is sent. PostgreSQL delivers the notification after commit.
CREATE FUNCTION public.moomoo_notify_chat() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_TABLE_NAME = 'group_messages' THEN
    PERFORM pg_notify('moomoo_chat', 'group:' || NEW.group_id::text);
  ELSE
    PERFORM pg_notify('moomoo_chat', 'plan:' || NEW.plan_id::text);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.moomoo_notify_chat() FROM PUBLIC;

CREATE TRIGGER moomoo_group_chat_notification
AFTER INSERT ON "group_messages" FOR EACH ROW EXECUTE FUNCTION public.moomoo_notify_chat();

CREATE TRIGGER moomoo_plan_chat_notification
AFTER INSERT ON "plan_messages" FOR EACH ROW EXECUTE FUNCTION public.moomoo_notify_chat();
