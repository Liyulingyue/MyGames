//! 运维小工具：设置/重置某账号密码、授予管理员。
//!
//! 用法：
//!   cargo run -p gateway --bin admin -- set-password <username> <password>
//!   cargo run -p gateway --bin admin -- grant-admin <username>
//!   cargo run -p gateway --bin admin -- list-admins
//!
//! 与 gateway 共用同一个 SQLite 文件（data/mygames.db）。

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHasher, SaltString},
    Argon2,
};
use rusqlite::Connection;

fn db_path() -> String {
    // 允许用环境变量覆盖，默认与 gateway 相同
    std::env::var("MYGAMES_DB").unwrap_or_else(|_| "data/mygames.db".to_string())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 {
        eprintln!("用法:\n  admin set-password <username> <password>\n  admin grant-admin <username>\n  admin list-admins");
        std::process::exit(1);
    }
    let cmd = args[1].as_str();
    let conn = match Connection::open(db_path()) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("打开数据库失败: {}", e);
            std::process::exit(1);
        }
    };

    match cmd {
        "set-password" if args.len() >= 4 => {
            let (user, pass) = (&args[2], &args[3]);
            let salt = SaltString::generate(&mut OsRng);
            let hash = match Argon2::default().hash_password(pass.as_bytes(), &salt) {
                Ok(h) => h.to_string(),
                Err(e) => {
                    eprintln!("散列失败: {}", e);
                    std::process::exit(1);
                }
            };
            match conn.execute(
                "UPDATE users SET pass_hash = ?1 WHERE username = ?2",
                rusqlite::params![hash, user],
            ) {
                Ok(n) if n > 0 => println!("已重置 {} 的密码", user),
                Ok(_) => println!("用户不存在: {}", user),
                Err(e) => eprintln!("更新失败: {}", e),
            }
        }
        "grant-admin" if args.len() >= 3 => {
            let user = &args[2];
            match conn.execute(
                "UPDATE users SET is_admin = 1 WHERE username = ?1",
                rusqlite::params![user],
            ) {
                Ok(n) if n > 0 => println!("{} 已获得管理员权限", user),
                Ok(_) => println!("用户不存在: {}", user),
                Err(e) => eprintln!("更新失败: {}", e),
            }
        }
        "list-admins" => {
            let mut stmt = conn
                .prepare("SELECT id, username FROM users WHERE is_admin = 1")
                .expect("prepare");
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
                .expect("query");
            for row in rows.flatten() {
                println!("{} ({})", row.1, row.0);
            }
        }
        _ => {
            eprintln!("未知命令");
            std::process::exit(1);
        }
    }
}
