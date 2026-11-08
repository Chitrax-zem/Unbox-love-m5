/** Small built-in blocklist of very common passwords (lower-case). Not exhaustive; it removes the worst offenders. */
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  'password', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'password1', 'letmein', 'welcome', 'welcome1', 'admin', 'administrator',
  'qwerty', 'qwertyuiop', 'qwerty123', 'asdfghjkl', 'zxcvbnm', 'azertyuiop', '1q2w3e4r', '1q2w3e4r5t', 'iloveyou',
  'monkey', 'dragon', 'football', 'baseball', 'superman', 'batman', 'sunshine', 'princess', 'shadow', 'master',
  'trustno1', 'abc123', 'abcd1234', 'abcdefgh', 'abcdefghij', 'login', 'hello', 'freedom', 'whatever', 'starwars',
  '0123456789', '1234567890', '123456789', '12345678', '1234567', '123456', '11111111', '1111111111', '0000000000',
  'india', 'india123', 'cricket', 'krishna', 'ganesh', 'shiva', 'jaishriram', 'bollywood', 'mumbai', 'delhi123',
  'unboxlove', 'unbox love', 'unboxlove123', 'giftbox', 'ilovegifts', 'changeme', 'default', 'guest', 'test',
  'testtest', 'password!', 'passwordpassword', 'iloveyou1', 'lovelove', 'loveyou', 'myspace', 'internet', 'computer',
]);
