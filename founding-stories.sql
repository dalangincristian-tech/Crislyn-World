insert into public.tree_stories (tree_id, profile_id, content)
select t.id, t.planted_by, v.content
from (values
  ('Tree 01', $s1$When I was a child, we picked calamansi from a neighbor's tree. It wasn't our tree, and we never asked permission. The neighbor threw stones at us.

That moment stayed with me. Out of it came a promise I made to myself: one day I would plant my own calamansi tree, and I would not give any of its fruit to that neighbor.

Now that I am part of this community, I have the chance to keep that promise. I chose calamansi because it carries something I decided as a child. By planting this tree, and by recording how it grows here in Crislyn World, I am turning an old memory into something I can look after and watch grow.$s1$),
  ('Tree 02', $s2$I chose mahogany because I want to preserve it. For me, planting a tree is not only about growing something today. It is about making sure there is something left for others to see tomorrow.

In my generation, I see fewer and fewer trees in our surroundings. I want the children of the next generation to still have mahogany trees to see.

That is why I planted a mahogany. It is my small way of preserving it, so that years from now, when new children look around, there is still at least one mahogany standing for them to see.$s2$)
) as v(tn, content)
join public.trees t on t.tree_number = v.tn
where t.planted_by is not null
on conflict (tree_id) do update
  set profile_id = excluded.profile_id,
      content = excluded.content,
      updated_at = now();
