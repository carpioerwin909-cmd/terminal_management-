import{writeFile}from'node:fs/promises';
import{createInterface}from'node:readline/promises';
import{stdin,stdout}from'node:process';
import{passwordHash}from'../src/auth.js';
const output=process.argv[2];if(!output){console.error('Usage: node scripts/bootstrap-admin.mjs <private-output.sql>');process.exit(1);}
const rl=createInterface({input:stdin,output:stdout});
try{const username=(await rl.question('Administrator username: ')).trim().toLowerCase();if(!/^[a-z0-9._-]{3,50}$/.test(username))throw Error('Use 3–50 letters, numbers, dots, underscores or hyphens.');
const password=await rl.question('Initial password (visible locally; 12–128 characters): ');const hash=await passwordHash(password);const quote=s=>"'"+s.replace(/'/g,"''")+"'";
await writeFile(output,"INSERT INTO users(fullname,username,password,role,status,must_change_password) SELECT 'Administrator',"+quote(username)+","+quote(hash)+",'Admin','Active',1 WHERE NOT EXISTS(SELECT 1 FROM users WHERE role='Admin');\n",{flag:'wx',mode:0o600});
console.log('Created private bootstrap SQL. Import only into the intended empty database.');}finally{rl.close();}
