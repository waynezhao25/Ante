import os
import psycopg

def test_connection():
    conn_string = os.environ["TEST_DATABASE_URL"]

    with psycopg.connect(conn_string) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT current_database();")
            db_name = cur.fetchone()[0]
            print("Connected to", db_name)


if __name__ == "__main__":
    test_connection()
