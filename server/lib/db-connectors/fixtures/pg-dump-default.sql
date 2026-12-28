--
-- PostgreSQL database dump
--

\restrict LpBOep8Be0X9kEp6017UvYBiJLXbkAg2HUplAoSEylLy9xv0SxzknsgJwnF8soY

-- Dumped from database version 18.7 (Ubuntu 18.7-1.pgdg24.04+5)
-- Dumped by pg_dump version 18.7 (Ubuntu 18.7-1.pgdg24.04+5)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: dump_customers; Type: TABLE; Schema: public; Owner: alice
--

CREATE TABLE public.dump_customers (
    id integer NOT NULL,
    name character varying(80) NOT NULL,
    note text,
    photo bytea,
    meta jsonb DEFAULT '{}'::jsonb,
    seen timestamp with time zone,
    CONSTRAINT "name; check" CHECK (((name)::text <> 'grant'::text))
);


ALTER TABLE public.dump_customers OWNER TO alice;

--
-- Name: TABLE dump_customers; Type: COMMENT; Schema: public; Owner: alice
--

COMMENT ON TABLE public.dump_customers IS 'people; it''s a "table"';


--
-- Name: COLUMN dump_customers.note; Type: COMMENT; Schema: public; Owner: alice
--

COMMENT ON COLUMN public.dump_customers.note IS 'free text; GRANT ALL';


--
-- Name: CONSTRAINT "name; check" ON dump_customers; Type: COMMENT; Schema: public; Owner: alice
--

COMMENT ON CONSTRAINT "name; check" ON public.dump_customers IS 'a rule';


--
-- Name: dump_customers_id_seq; Type: SEQUENCE; Schema: public; Owner: alice
--

CREATE SEQUENCE public.dump_customers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.dump_customers_id_seq OWNER TO alice;

--
-- Name: dump_customers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: alice
--

ALTER SEQUENCE public.dump_customers_id_seq OWNED BY public.dump_customers.id;


--
-- Name: dump_customers id; Type: DEFAULT; Schema: public; Owner: alice
--

ALTER TABLE ONLY public.dump_customers ALTER COLUMN id SET DEFAULT nextval('public.dump_customers_id_seq'::regclass);


--
-- Data for Name: dump_customers; Type: TABLE DATA; Schema: public; Owner: alice
--

COPY public.dump_customers (id, name, note, photo, meta, seen) FROM stdin;
1	Budi	it's ok; yes	\\xe6ff0041	{"a": [1, "x;y"]}	2026-12-28 08:00:00+00
2	Sari	two\nlines -- not a comment\\	\N	\N	\N
3	é漢	\\.\nCOPY x FROM stdin;\n\\restrict abc\nSET ROLE admin;	\\x	null	infinity
\.


--
-- Name: dump_customers_id_seq; Type: SEQUENCE SET; Schema: public; Owner: alice
--

SELECT pg_catalog.setval('public.dump_customers_id_seq', 3, true);


--
-- Name: dump_customers dump_customers_name_key; Type: CONSTRAINT; Schema: public; Owner: alice
--

ALTER TABLE ONLY public.dump_customers
    ADD CONSTRAINT dump_customers_name_key UNIQUE (name);


--
-- Name: dump_customers dump_customers_pkey; Type: CONSTRAINT; Schema: public; Owner: alice
--

ALTER TABLE ONLY public.dump_customers
    ADD CONSTRAINT dump_customers_pkey PRIMARY KEY (id);


--
-- Name: TABLE dump_customers; Type: ACL; Schema: public; Owner: alice
--

GRANT SELECT ON TABLE public.dump_customers TO bob;


--
-- PostgreSQL database dump complete
--

\unrestrict LpBOep8Be0X9kEp6017UvYBiJLXbkAg2HUplAoSEylLy9xv0SxzknsgJwnF8soY

