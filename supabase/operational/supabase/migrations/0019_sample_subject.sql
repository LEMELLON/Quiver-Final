-- Removable sample subject "Computer Systems Security basics", visible read-only to every user.
-- Remove with supabase/operational/supabase/remove_sample_subject.sql (deletes the subject; everything cascades).
-- Owner is an unloginable placeholder auth user (subjects.owner_id is NOT NULL); all real users are viewers.
-- Content is stored through import_quiz, so answer keys land only in quiz_secrets.variant_answer_keys.

-- Privacy: every user is a viewer of the sample subject, so viewers must not enumerate its members
-- (emails/names of all users). For the sample id only owners/editors see others; viewers see just themselves.
-- Applies to list_subject_members, subject_members_select and profiles_select_comember (grants are kept).
CREATE OR REPLACE FUNCTION public.list_subject_members(p_subject_id uuid)
RETURNS TABLE (user_id uuid, email text, display_name text, role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT sm.user_id, u.email::text, p.display_name, sm.role
  FROM public.subject_members sm
  JOIN auth.users u ON u.id = sm.user_id
  LEFT JOIN public.profiles p ON p.id = sm.user_id
  WHERE sm.subject_id = p_subject_id
    AND public.has_subject_role(p_subject_id, ARRAY['owner','editor','viewer'])
    AND (p_subject_id <> '00000000-0000-4000-a000-00000000c55a'
         OR sm.user_id = auth.uid()
         OR public.has_subject_role(p_subject_id, ARRAY['owner','editor']))
  ORDER BY sm.created_at;
$$;

DROP POLICY IF EXISTS subject_members_select ON public.subject_members;
CREATE POLICY subject_members_select ON public.subject_members
  FOR SELECT USING (
    public.has_subject_role(subject_id, ARRAY['owner','editor','viewer'])
    AND (subject_id <> '00000000-0000-4000-a000-00000000c55a'
         OR user_id = auth.uid()
         OR public.has_subject_role(subject_id, ARRAY['owner','editor'])));

DROP POLICY IF EXISTS profiles_select_comember ON public.profiles;
CREATE POLICY profiles_select_comember ON public.profiles FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.subject_members me
    JOIN public.subject_members them ON them.subject_id = me.subject_id
    WHERE me.user_id = auth.uid() AND them.user_id = profiles.id
      AND me.subject_id <> '00000000-0000-4000-a000-00000000c55a'
  )
);

-- New users auto-join the sample subject as viewers (no-op once the subject is gone).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.subject_members (subject_id, user_id, role)
  SELECT id, NEW.id, 'viewer' FROM public.subjects WHERE id = '00000000-0000-4000-a000-00000000c55a'
  ON CONFLICT (subject_id, user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DO $seed$
DECLARE
  c_subject constant uuid := '00000000-0000-4000-a000-00000000c55a';
  c_owner constant uuid := '00000000-0000-4000-a000-00000000c55b';
  v_topic uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.subjects WHERE id = c_subject) THEN
    RETURN;
  END IF;

  -- Placeholder owner: empty password hash, no identity row, cannot sign in. handle_new_user creates its profile.
  -- Token columns are '' (not NULL) because GoTrue scans them into non-null strings.
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new)
  VALUES (c_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'sample-subject@quiver.invalid', '', now(),
          '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Quiver Samples"}'::jsonb, now(), now(),
          '', '', '', '')
  ON CONFLICT DO NOTHING;

  -- import_quiz is SECURITY INVOKER and checks auth.uid(), so act as the owner for this transaction.
  PERFORM set_config('request.jwt.claim.sub', c_owner::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c_owner)::text, true);

  INSERT INTO public.subjects (id, owner_id, title, description)
  VALUES (c_subject, c_owner, 'Computer Systems Security (Sample)',
          'Sample subject: computer systems security basics. Read-only; it can be removed by the site admin.');
  INSERT INTO public.topics (subject_id, title) VALUES (c_subject, 'Computer Systems Security basics')
  RETURNING id INTO v_topic;

  PERFORM public.import_quiz(c_subject, $j${"formatVersion":"2","title":"CIA Triad and Core Principles","description":"Confidentiality, integrity, availability and the principles behind secure design.","sections":[{"ref":"a","title":"The CIA Triad","description":"The three core security goals."},{"ref":"b","title":"Principles and Risk","description":"Least privilege, defense in depth and risk."}],"questions":[{"sectionRef":"a","tier":1,"sourcePage":1,"targetTerm":"confidentiality","answerSnippet":"Confidentiality keeps information from unauthorized disclosure.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Which property of the CIA triad ensures that information is not disclosed to unauthorized parties?","choices":["Confidentiality","Integrity","Availability","Non-repudiation"],"answer":{"index":0},"isDefault":true},{"type":"mcq","stemStyle":"declarative","text":"Preventing unauthorized disclosure of data is the goal of which CIA property?","choices":["Availability","Confidentiality","Integrity","Accountability"],"answer":{"index":1},"isDefault":false}]},{"sectionRef":"a","tier":1,"sourcePage":1,"targetTerm":"integrity","answerSnippet":"Integrity means data is not altered by unauthorized parties.","variants":[{"type":"true_false","stemStyle":"interrogative","text":"Integrity means that data is protected from unauthorized modification.","choices":["True","False"],"answer":{"index":0},"isDefault":true}]},{"sectionRef":"a","tier":2,"sourcePage":1,"targetTerm":"availability","answerSnippet":"A distributed denial-of-service attack makes a system unavailable to legitimate users.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"A distributed denial-of-service (DDoS) attack primarily threatens which property?","choices":["Confidentiality","Integrity","Availability","Authenticity"],"answer":{"index":2},"isDefault":true}]},{"sectionRef":"a","tier":1,"sourcePage":1,"targetTerm":"CIA triad","answerSnippet":"The CIA triad is Confidentiality, Integrity and Availability.","variants":[{"type":"checkbox","stemStyle":"interrogative","text":"Which of the following are the three components of the CIA triad?","choices":["Confidentiality","Integrity","Availability","Authentication","Accountability"],"answer":{"indices":[0,1,2]},"isDefault":true}]},{"sectionRef":"a","tier":1,"sourcePage":1,"targetTerm":"availability","answerSnippet":"The third property of the CIA triad is availability.","variants":[{"type":"sentence","stemStyle":"blank","text":"Confidentiality, Integrity and ___ make up the CIA triad.","choices":[],"answer":{"texts":["availability"]},"isDefault":true}]},{"sectionRef":"b","tier":1,"sourcePage":1,"targetTerm":"least privilege","answerSnippet":"Least privilege gives users only the access their job requires.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Giving users only the access needed to do their job is known as:","choices":["Defense in depth","Least privilege","Separation of duties","Security through obscurity"],"answer":{"index":1},"isDefault":true},{"type":"mcq","stemStyle":"declarative","text":"Granting a user the minimum permissions required for their role follows which principle?","choices":["Least privilege","Defense in depth","Non-repudiation","Obscurity"],"answer":{"index":0},"isDefault":false}]},{"sectionRef":"b","tier":2,"sourcePage":1,"targetTerm":"defense in depth","answerSnippet":"Layered controls mean one failure does not expose the whole system.","variants":[{"type":"true_false","stemStyle":"interrogative","text":"Relying on a single security control is considered a best practice.","choices":["True","False"],"answer":{"index":1},"isDefault":true}]},{"sectionRef":"b","tier":2,"sourcePage":1,"targetTerm":"availability","answerSnippet":"Losing the only copy of data to a disk failure harms availability.","variants":[{"type":"situational","stemStyle":"scenario","text":"A company keeps customer data on one server with no backups, and the disk fails. Which CIA property was most directly harmed?","choices":["Confidentiality","Integrity","Availability","Authentication"],"answer":{"index":2},"isDefault":true}]},{"sectionRef":"b","tier":2,"sourcePage":1,"targetTerm":"risk","answerSnippet":"Risk combines how likely a threat is to exploit a vulnerability with the impact if it does.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Risk is commonly assessed as a combination of:","choices":["Likelihood and impact","Cost and time","Confidentiality and integrity","Detection and response"],"answer":{"index":0},"isDefault":true}]},{"sectionRef":"b","tier":3,"sourcePage":1,"targetTerm":"defense in depth","answerSnippet":"Layering multiple controls is called defense in depth.","variants":[{"type":"sentence","stemStyle":"blank","text":"Using multiple layers of security controls is known as defense in ___.","choices":[],"answer":{"texts":["depth"]},"isDefault":true}]}]}$j$::jsonb);
  PERFORM public.import_quiz(c_subject, $j${"formatVersion":"2","title":"Authentication and Access Control","description":"Proving identity and deciding what authenticated users may do.","sections":[{"ref":"a","title":"Authentication","description":"Factors, MFA and password storage."},{"ref":"b","title":"Authorization and Access Control","description":"RBAC, DAC and AAA."}],"questions":[{"sectionRef":"a","tier":1,"sourcePage":1,"targetTerm":"authentication factors","answerSnippet":"A password is something you know.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Which of these is a \"something you know\" authentication factor?","choices":["Fingerprint","Password","Smart card","Hardware token"],"answer":{"index":1},"isDefault":true}]},{"sectionRef":"a","tier":2,"sourcePage":1,"targetTerm":"authentication factors","answerSnippet":"Smart cards, security keys and authenticator apps are something you have.","variants":[{"type":"checkbox","stemStyle":"interrogative","text":"Which are examples of \"something you have\"?","choices":["Smart card","PIN","Hardware security key","Fingerprint","Authenticator app on a phone"],"answer":{"indices":[0,2,4]},"isDefault":true}]},{"sectionRef":"a","tier":1,"sourcePage":1,"targetTerm":"multi-factor authentication","answerSnippet":"MFA requires factors from two or more different categories.","variants":[{"type":"true_false","stemStyle":"interrogative","text":"Multi-factor authentication combines two or more different categories of factors.","choices":["True","False"],"answer":{"index":0},"isDefault":true}]},{"sectionRef":"a","tier":2,"sourcePage":1,"targetTerm":"salted hash","answerSnippet":"Hashing means a leaked database does not directly reveal passwords; salts defeat precomputed tables.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Why should passwords be stored as salted hashes rather than plaintext?","choices":["So users can recover their original password","So a database leak does not directly reveal passwords","To make logins faster","To avoid needing passwords"],"answer":{"index":1},"isDefault":true},{"type":"mcq","stemStyle":"declarative","text":"A database of password hashes is stolen. Why is that better than a database of plaintext passwords?","choices":["Hashes cannot be stolen","Attackers do not directly see the passwords","Hashes are never crackable","Hashes speed up logins"],"answer":{"index":1},"isDefault":false}]},{"sectionRef":"a","tier":1,"sourcePage":1,"targetTerm":"authentication","answerSnippet":"Authentication verifies a claimed identity.","variants":[{"type":"sentence","stemStyle":"blank","text":"Verifying that a user is who they claim to be is called ___.","choices":[],"answer":{"texts":["authentication"]},"isDefault":true}]},{"sectionRef":"b","tier":1,"sourcePage":1,"targetTerm":"authorization","answerSnippet":"Authorization decides what an authenticated user may do.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Which step determines what an authenticated user is allowed to do?","choices":["Authentication","Authorization","Accounting","Identification"],"answer":{"index":1},"isDefault":true}]},{"sectionRef":"b","tier":2,"sourcePage":1,"targetTerm":"RBAC","answerSnippet":"RBAC assigns permissions to roles and roles to users.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"In role-based access control (RBAC), permissions are assigned to:","choices":["Individual files only","Roles, which are then assigned to users","Network packets","Passwords"],"answer":{"index":1},"isDefault":true}]},{"sectionRef":"b","tier":2,"sourcePage":1,"targetTerm":"DAC","answerSnippet":"In discretionary access control the resource owner sets access.","variants":[{"type":"true_false","stemStyle":"interrogative","text":"Under discretionary access control (DAC), the owner of a resource decides who can access it.","choices":["True","False"],"answer":{"index":0},"isDefault":true},{"type":"true_false","stemStyle":"declarative","text":"In DAC, access to a resource is decided by the resource owner.","choices":["True","False"],"answer":{"index":0},"isDefault":false}]},{"sectionRef":"b","tier":2,"sourcePage":1,"targetTerm":"least privilege","answerSnippet":"An intern with unneeded payroll access violates least privilege.","variants":[{"type":"situational","stemStyle":"scenario","text":"A new intern can open the payroll database even though their job does not require it. Which principle was violated?","choices":["Least privilege","Non-repudiation","Availability","Hashing"],"answer":{"index":0},"isDefault":true}]},{"sectionRef":"b","tier":3,"sourcePage":1,"targetTerm":"AAA","answerSnippet":"AAA stands for Authentication, Authorization and Accounting.","variants":[{"type":"checkbox","stemStyle":"interrogative","text":"Which of these make up the AAA framework?","choices":["Authentication","Authorization","Accounting","Availability","Encryption"],"answer":{"indices":[0,1,2]},"isDefault":true}]}]}$j$::jsonb);
  PERFORM public.import_quiz(c_subject, $j${"formatVersion":"2","title":"Threats, Malware and Defenses","description":"Common attacks and the basic controls that counter them.","sections":[{"ref":"a","title":"Common Threats and Malware","description":"Phishing, malware and injection."},{"ref":"b","title":"Defenses and Cryptography","description":"Firewalls, encryption, hashing and patching."}],"questions":[{"sectionRef":"a","tier":1,"sourcePage":1,"targetTerm":"phishing","answerSnippet":"Phishing impersonates a trusted party to steal credentials.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Which attack tricks users into revealing credentials by impersonating a trusted entity, typically by email?","choices":["Phishing","SQL injection","Buffer overflow","Port scanning"],"answer":{"index":0},"isDefault":true},{"type":"mcq","stemStyle":"declarative","text":"An email that imitates a bank to steal a customer's login is an example of:","choices":["Ransomware","Phishing","Cross-site scripting","Denial of service"],"answer":{"index":1},"isDefault":false}]},{"sectionRef":"a","tier":1,"sourcePage":1,"targetTerm":"ransomware","answerSnippet":"Ransomware encrypts files and demands payment.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Malware that encrypts a victim's files and demands payment is called:","choices":["Spyware","Worm","Ransomware","Adware"],"answer":{"index":2},"isDefault":true}]},{"sectionRef":"a","tier":2,"sourcePage":1,"targetTerm":"worm","answerSnippet":"Worms self-propagate across networks without user action.","variants":[{"type":"true_false","stemStyle":"interrogative","text":"A worm can spread across a network without a user running an infected file.","choices":["True","False"],"answer":{"index":0},"isDefault":true}]},{"sectionRef":"a","tier":2,"sourcePage":1,"targetTerm":"malware","answerSnippet":"Trojans, worms and keyloggers are malware; firewalls and VPNs are defenses.","variants":[{"type":"checkbox","stemStyle":"interrogative","text":"Which of the following are types of malware?","choices":["Trojan","Worm","Firewall","Keylogger","VPN"],"answer":{"indices":[0,1,3]},"isDefault":true}]},{"sectionRef":"a","tier":2,"sourcePage":1,"targetTerm":"SQL injection","answerSnippet":"Injecting SQL into an input that is concatenated into a query can bypass authentication.","variants":[{"type":"situational","stemStyle":"scenario","text":"An attacker types ' OR '1'='1 into a login form and gets in without a password. What kind of attack is this?","choices":["SQL injection","Phishing","Man-in-the-middle","Brute force"],"answer":{"index":0},"isDefault":true}]},{"sectionRef":"b","tier":1,"sourcePage":1,"targetTerm":"firewall","answerSnippet":"A firewall filters traffic according to rules.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Which tool filters network traffic according to security rules?","choices":["Firewall","Compiler","Debugger","Hash function"],"answer":{"index":0},"isDefault":true}]},{"sectionRef":"b","tier":1,"sourcePage":1,"targetTerm":"symmetric encryption","answerSnippet":"Symmetric encryption uses one shared key.","variants":[{"type":"true_false","stemStyle":"interrogative","text":"Symmetric encryption uses the same key for encryption and decryption.","choices":["True","False"],"answer":{"index":0},"isDefault":true}]},{"sectionRef":"b","tier":3,"sourcePage":1,"targetTerm":"hash function","answerSnippet":"Pre-image resistance makes it infeasible to recover the input from the hash.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Which hash property makes it infeasible to recover the input from its output?","choices":["Collision","Pre-image resistance","Symmetry","Salting"],"answer":{"index":1},"isDefault":true}]},{"sectionRef":"b","tier":2,"sourcePage":1,"targetTerm":"TLS","answerSnippet":"HTTPS uses TLS, the successor to SSL.","variants":[{"type":"sentence","stemStyle":"blank","text":"HTTPS secures web traffic using the ___ protocol, the successor to SSL.","choices":[],"answer":{"texts":["TLS","Transport Layer Security"]},"isDefault":true}]},{"sectionRef":"b","tier":1,"sourcePage":1,"targetTerm":"patching","answerSnippet":"Patching closes known vulnerabilities before attackers exploit them.","variants":[{"type":"mcq","stemStyle":"interrogative","text":"Applying security patches promptly mainly helps to:","choices":["Close known vulnerabilities","Increase network speed","Remove the need for passwords","Encrypt backups"],"answer":{"index":0},"isDefault":true},{"type":"mcq","stemStyle":"declarative","text":"Why should systems be updated as soon as security patches are released?","choices":["To fix known vulnerabilities before attackers exploit them","To make the interface look newer","To increase disk space","To disable logging"],"answer":{"index":0},"isDefault":false}]}]}$j$::jsonb);

  UPDATE public.quizzes SET topic_id = v_topic WHERE subject_id = c_subject;

  -- Backfill: every existing user becomes a viewer.
  INSERT INTO public.subject_members (subject_id, user_id, role)
  SELECT c_subject, id, 'viewer' FROM public.profiles WHERE id <> c_owner
  ON CONFLICT (subject_id, user_id) DO NOTHING;
END
$seed$;
