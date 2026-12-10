-- Nexora Central Business Schema

-- 1. Roles & Departments
CREATE TABLE roles (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    level INTEGER NOT NULL
);

INSERT INTO roles (name, level) VALUES 
('CEO', 1), 
('Director', 2), 
('Finance Manager', 2), 
('HR Manager', 2), 
('Department Manager', 2), 
('Developer', 2), 
('Accountant', 2),
('Director Assistant', 3), 
('Finance Assistant', 3), 
('HR Assistant', 3), 
('Department Assistant', 3), 
('Technical Assistant', 3), 
('Accounting Assistant', 3), 
('Employee', 3);

CREATE TABLE departments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    description TEXT
);

-- 2. Authorized Emails (Security Gate)
CREATE TABLE authorized_emails (
    email TEXT PRIMARY KEY,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 3. Employee Profiles
CREATE TABLE employees (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    phone TEXT,
    country TEXT,
    department_id UUID REFERENCES departments(id),
    role_id INTEGER REFERENCES roles(id),
    employment_id TEXT UNIQUE,
    supervisor_id UUID REFERENCES employees(id),
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
