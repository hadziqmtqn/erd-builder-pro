--
-- PostgreSQL database dump
--

\restrict 8mY8KOAXYdNoFi7Wj41fXWy4pyJEsbRdH9rbwyldmAWCyGhLMyny6PcYWhRneom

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

--
-- Name: dump_ticket_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.dump_ticket_seq
    START WITH 10
    INCREMENT BY -2
    MINVALUE -100
    MAXVALUE 10
    CACHE 1
    CYCLE;


--
-- Name: SEQUENCE dump_ticket_seq; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON SEQUENCE public.dump_ticket_seq IS 'tickets';


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: Dump Orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Dump Orders" (
    id bigint NOT NULL,
    "it's" integer,
    qty numeric(10,2) DEFAULT 1.5,
    total numeric GENERATED ALWAYS AS ((qty * (2)::numeric)) STORED,
    ticket bigint DEFAULT nextval('public.dump_ticket_seq'::regclass)
);


--
-- Name: Dump Orders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public."Dump Orders" ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public."Dump Orders_id_seq"
    START WITH 100
    INCREMENT BY 5
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: dump_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE UNLOGGED TABLE public.dump_cache (
    id integer NOT NULL
);


--
-- Name: dump_cache_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE UNLOGGED SEQUENCE public.dump_cache_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: dump_cache_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.dump_cache_id_seq OWNED BY public.dump_cache.id;


--
-- Name: dump_customers; Type: TABLE; Schema: public; Owner: -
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


--
-- Name: TABLE dump_customers; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.dump_customers IS 'people; it''s a "table"';


--
-- Name: COLUMN dump_customers.note; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.dump_customers.note IS 'free text; GRANT ALL';


--
-- Name: CONSTRAINT "name; check" ON dump_customers; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON CONSTRAINT "name; check" ON public.dump_customers IS 'a rule';


--
-- Name: dump_customers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.dump_customers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: dump_customers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.dump_customers_id_seq OWNED BY public.dump_customers.id;


--
-- Name: dump_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dump_logs (
    id smallint NOT NULL,
    day date NOT NULL
)
PARTITION BY RANGE (day);


--
-- Name: dump_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.dump_logs_id_seq
    AS smallint
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: dump_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.dump_logs_id_seq OWNED BY public.dump_logs.id;


--
-- Name: dump_logs_2026; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dump_logs_2026 (
    id smallint DEFAULT nextval('public.dump_logs_id_seq'::regclass) CONSTRAINT dump_logs_id_not_null NOT NULL,
    day date CONSTRAINT dump_logs_day_not_null NOT NULL
);


--
-- Name: dump_logs_2026; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dump_logs ATTACH PARTITION public.dump_logs_2026 FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');


--
-- Name: dump_cache id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dump_cache ALTER COLUMN id SET DEFAULT nextval('public.dump_cache_id_seq'::regclass);


--
-- Name: dump_customers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dump_customers ALTER COLUMN id SET DEFAULT nextval('public.dump_customers_id_seq'::regclass);


--
-- Name: dump_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dump_logs ALTER COLUMN id SET DEFAULT nextval('public.dump_logs_id_seq'::regclass);


--
-- Data for Name: Dump Orders; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public."Dump Orders" OVERRIDING SYSTEM VALUE VALUES (100, 1, 3.00, DEFAULT, 10);
INSERT INTO public."Dump Orders" OVERRIDING SYSTEM VALUE VALUES (105, 2, 4.25, DEFAULT, 8);
INSERT INTO public."Dump Orders" OVERRIDING SYSTEM VALUE VALUES (110, NULL, NULL, DEFAULT, 6);


--
-- Data for Name: dump_cache; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: dump_customers; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.dump_customers VALUES (1, 'Budi', 'it''s ok; yes', '\xe6ff0041', '{"a": [1, "x;y"]}', '2026-12-28 08:00:00+00');
INSERT INTO public.dump_customers VALUES (2, 'Sari', 'two
lines -- not a comment\', NULL, NULL, NULL);
INSERT INTO public.dump_customers VALUES (3, 'é漢', '\.
COPY x FROM stdin;
\restrict abc
SET ROLE admin;', '\x', 'null', 'infinity');


--
-- Data for Name: dump_logs_2026; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.dump_logs_2026 VALUES (1, '2026-05-05');


--
-- Name: Dump Orders_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public."Dump Orders_id_seq"', 110, true);


--
-- Name: dump_cache_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.dump_cache_id_seq', 1, false);


--
-- Name: dump_customers_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.dump_customers_id_seq', 3, true);


--
-- Name: dump_logs_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.dump_logs_id_seq', 1, true);


--
-- Name: dump_ticket_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.dump_ticket_seq', 6, true);


--
-- Name: Dump Orders Dump Orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Dump Orders"
    ADD CONSTRAINT "Dump Orders_pkey" PRIMARY KEY (id);


--
-- Name: dump_customers dump_customers_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dump_customers
    ADD CONSTRAINT dump_customers_name_key UNIQUE (name);


--
-- Name: dump_customers dump_customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dump_customers
    ADD CONSTRAINT dump_customers_pkey PRIMARY KEY (id);


--
-- Name: dump_logs dump_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dump_logs
    ADD CONSTRAINT dump_logs_pkey PRIMARY KEY (id, day);


--
-- Name: dump_logs_2026 dump_logs_2026_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dump_logs_2026
    ADD CONSTRAINT dump_logs_2026_pkey PRIMARY KEY (id, day);


--
-- Name: dump orders by qty; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "dump orders by qty" ON public."Dump Orders" USING btree (qty DESC) WHERE (qty > (0)::numeric);


--
-- Name: INDEX "dump orders by qty"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON INDEX public."dump orders by qty" IS 'fast; index';


--
-- Name: dump_logs_2026_pkey; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.dump_logs_pkey ATTACH PARTITION public.dump_logs_2026_pkey;


--
-- Name: Dump Orders Dump Orders_it's_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Dump Orders"
    ADD CONSTRAINT "Dump Orders_it's_fkey" FOREIGN KEY ("it's") REFERENCES public.dump_customers(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict 8mY8KOAXYdNoFi7Wj41fXWy4pyJEsbRdH9rbwyldmAWCyGhLMyny6PcYWhRneom

