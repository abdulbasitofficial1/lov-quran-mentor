GRANT SELECT ON TABLE public.hifz_progress TO authenticated;

CREATE POLICY "Parents view linked child hifz progress"
ON public.hifz_progress
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.parent_child_links AS links
    WHERE links.parent_id = (SELECT auth.uid())
      AND links.child_id = hifz_progress.user_id
  )
);