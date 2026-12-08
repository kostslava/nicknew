insert into public.admins (email) values ('nickstoyanov19@gmail.com'), ('jerseykingdomsoccer@gmail.com') on conflict do nothing;

insert into public.products (slug, name, subtitle, category, fit, price, description, color, accent, featured, sort) values
('westbridge-home-25-26','Westbridge Home','Home 25/26','home','fan',64,'Classic home shirt with a ribbed collar and a relaxed supporter fit.','#1F4FA3','#FFFFFF',true,1),
('north-city-away-25-26','North City Away','Away 25/26','away','player',89,'Lightweight away shirt in a slim, stretchy player cut. Size up one.','#B3202F','#F4D7DA',true,2),
('old-town-retro-1998','Old Town Retro','Home 1998','retro','fan',69,'Pinstriped 1998 home shirt, remade in a soft modern fabric.','#ECE7D8','#2F5A47',true,3),
('east-borough-third-25-26','East Borough Third','Third 25/26','third','player',92,'Midnight third shirt with a sash detail. Slim player cut.','#1E2630','#9BE15D',true,4)
on conflict (slug) do nothing;
